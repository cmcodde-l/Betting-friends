import { useEffect, useRef } from "react";
import { supabase } from "./supabase";
import type { Activity, Book, Fixture, MatchEvent, Result, SharedTicket } from "./types";
import { plain } from "./format";

const TICKET_SELECT = "*, shared_picks(*, shared_pick_votes(*)), shared_stakes(*), shared_reactions(*), messages(count)";
const byKickoff = (t: SharedTicket) => {
  // Un état « en direct » ou « terminé » pour un match qui n'a pas commencé est faux (match reporté, donnée de la veille…)
  for (const p of t.shared_picks ?? []) {
    if (p.result === "pending" && (p.status === "live" || p.status === "ended") && Date.parse(p.kickoff) > Date.now() + 15 * 60000) {
      p.status = "prematch"; p.score = null; p.minute = null;
    }
  }
  t.shared_picks?.sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff) || a.created_at.localeCompare(b.created_at));
  return t;
};

export async function loadTickets(groupId: string): Promise<SharedTicket[]> {
  const { data, error } = await supabase
    .from("shared_tickets")
    .select(TICKET_SELECT)
    .eq("group_id", groupId)
    .order("updated_at", { ascending: false })
    .limit(60);
  if (error) throw error;
  return ((data ?? []) as SharedTicket[]).map(byKickoff);
}

// Tous les tickets de tous mes groupes (la sécurité de la base ne renvoie que les miens)
export async function loadAllTickets(): Promise<SharedTicket[]> {
  const { data, error } = await supabase
    .from("shared_tickets")
    .select(TICKET_SELECT)
    .order("updated_at", { ascending: false })
    .limit(150);
  if (error) throw error;
  return ((data ?? []) as SharedTicket[]).map(byKickoff);
}

export async function loadTicket(id: string): Promise<SharedTicket | null> {
  const { data, error } = await supabase.from("shared_tickets").select(TICKET_SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? byKickoff(data as SharedTicket) : null;
}

// Matchs à venir proposés par le bookmaker choisi (un jour, ou une recherche sur 45 jours)
export async function loadMatches(book: Book, opts: { day?: string; query?: string }): Promise<MatchEvent[]> {
  // Pas de match qui commence dans moins de 5 min (il verrouillerait le ticket aussitôt)
  const soon = new Date(Date.now() + 6 * 60000).toISOString();
  let q = supabase
    .from("odds_events")
    .select("id, league, country, commence_time, home_team, away_team, odds")
    .not(`odds->${book}->X`, "is", null)
    .gt("commence_time", soon)
    .order("commence_time")
    .order("id");
  const text = plain(opts.query ?? "").replace(/[%_,()]/g, " ").trim();
  if (text) {
    for (const word of text.split(" ").slice(0, 4)) q = q.ilike("search", `%${word}%`);
    q = q.limit(150);
  } else if (opts.day) {
    // Journée à Paris : de minuit à minuit (heure locale)
    const noon = new Date(`${opts.day}T12:00:00Z`);
    const paris = noon.toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T");
    const offset = new Date(paris + "Z").getTime() - noon.getTime();
    const from = new Date(Date.parse(`${opts.day}T00:00:00Z`) - offset);
    q = q.gte("commence_time", from.toISOString()).lt("commence_time", new Date(from.getTime() + 86400000).toISOString()).limit(1000);
  } else {
    q = q.limit(300);
  }
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as MatchEvent[];
}

export async function loadActivity(ticketId: string): Promise<Activity[]> {
  const { data, error } = await supabase
    .from("shared_activity")
    .select("*")
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) throw error;
  return (data ?? []) as Activity[];
}

// Fiche d'un match du catalogue + calendrier des deux équipes autour de la date
export async function loadMatchInfo(p: { event_id: string; home: string; away: string; kickoff: string }): Promise<{
  event: MatchEvent | null;
  fixtures: Fixture[];
  results: Result[];
}> {
  const { data: ev } = await supabase
    .from("odds_events")
    .select("id, league, country, commence_time, home_team, away_team, odds, home_form, away_form, home_rank, away_rank, status, score, minute")
    .eq("id", p.event_id)
    .maybeSingle();
  const home = ev?.home_team ?? p.home, away = ev?.away_team ?? p.away;
  const t = Date.parse(ev?.commence_time ?? p.kickoff);
  const teams = [home, away].map((n: string) => `"${n.replace(/"/g, "")}"`).join(",");
  const [{ data: fx }, { data: rs }] = await Promise.all([
    supabase
      .from("odds_events")
      .select("id, commence_time, home_team, away_team, league")
      .or(`home_team.in.(${teams}),away_team.in.(${teams})`)
      .gt("commence_time", new Date().toISOString())
      .lte("commence_time", new Date(t + 15 * 86400000).toISOString())
      .order("commence_time")
      .limit(20),
    supabase
      .from("match_results")
      .select("id, kickoff, home_team, away_team, ft_home, ft_away, league")
      .or(`home_team.in.(${teams}),away_team.in.(${teams})`)
      .lt("kickoff", new Date(t).toISOString())
      .order("kickoff", { ascending: false })
      .limit(10),
  ]);
  return { event: (ev as MatchEvent) ?? null, fixtures: (fx ?? []) as Fixture[], results: (rs ?? []) as Result[] };
}

// Abonnement temps réel : rappelle `onChange` (regroupé) quand une table bouge
export function useRealtime(
  key: string,
  subs: { table: string; filter?: string; event?: "*" | "INSERT" | "UPDATE" | "DELETE" }[],
  onChange: (payload: any) => void,
  enabled = true,
) {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    let last: any;
    const fire = (payload: any) => {
      last = payload;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => cb.current(last), 250);
    };
    let ch = supabase.channel(`rt-${key}-${Math.random().toString(36).slice(2)}`);
    for (const s of subs) {
      ch = ch.on("postgres_changes" as any, { event: s.event ?? "*", schema: "public", table: s.table, filter: s.filter }, fire);
    }
    ch.subscribe();
    return () => {
      window.clearTimeout(timer);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
}

function store(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return value;
  } catch {
    return value ?? null;
  }
}

export const lastGroup = () => store("app-pari:last-group");
export const rememberGroup = (id: string) => store("app-pari:last-group", id);
export function pendingInvite(code?: string | null): string | null {
  return code === undefined ? store("app-pari:invite") : store("app-pari:invite", code || null);
}
export const seenSwipeHint = (set?: boolean) => (set ? store("app-pari:swipe-hint", "1") : store("app-pari:swipe-hint")) === "1";
