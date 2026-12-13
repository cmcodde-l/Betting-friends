import { useEffect, useRef } from "react";
import { supabase } from "./supabase";
import type { Ticket } from "./types";

export const TICKET_SELECT =
  "*, author:profiles!tickets_user_id_fkey(id, display_name, avatar_emoji), " +
  "selections(*, fixture:fixtures(id, kickoff, status, elapsed, league_id, league_name, home_id, home_name, home_logo, away_id, away_name, away_logo, home_goals, away_goals, ft_home, ft_away)), " +
  "ticket_money(stake, payout, cashout_amount), ticket_reactions(user_id, emoji), ticket_follows(user_id, kind), messages(count)";

function sortSelections(t: Ticket): Ticket {
  t.selections?.sort((a, b) => a.position - b.position);
  return t;
}

// Ajoute à chaque ticket la liste des potes qui l'ont joué aussi
async function attachCopies(list: Ticket[]): Promise<Ticket[]> {
  const ids = list.map((t) => t.id);
  if (ids.length === 0) return list;
  const { data } = await supabase.from("tickets").select("id, user_id, status, copied_from").in("copied_from", ids);
  for (const t of list) t.copies = (data ?? []).filter((c: any) => c.copied_from === t.id);
  return list;
}

export async function loadFeed(groupId: string, limit = 40): Promise<Ticket[]> {
  const { data, error } = await supabase
    .from("tickets")
    .select(TICKET_SELECT)
    .eq("group_id", groupId)
    .is("copied_from", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return attachCopies(((data ?? []) as unknown as Ticket[]).map(sortSelections));
}

export async function loadTicket(id: string): Promise<Ticket | null> {
  const { data, error } = await supabase.from("tickets").select(TICKET_SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [t] = await attachCopies([sortSelections(data as unknown as Ticket)]);
  return t;
}

export async function loadGroupTickets(groupId: string): Promise<Ticket[]> {
  const { data, error } = await supabase
    .from("tickets")
    .select("id, user_id, group_id, kind, total_odds, status, copied_from, collective_id, is_collective, created_at, settled_at, bookmaker, comment, stake_visible, selections(id, status, market, label, event_label, odds, sport, proposed_by), ticket_follows(user_id, kind), ticket_money(stake, payout, cashout_amount)")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return (data ?? []) as unknown as Ticket[];
}

// Abonnement temps réel : rappelle `onChange` (regroupé) quand une table bouge
export function useRealtime(
  key: string,
  subs: { table: string; filter?: string; event?: "*" | "INSERT" | "UPDATE" | "DELETE" }[],
  onChange: () => void,
  enabled = true,
) {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const fire = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => cb.current(), 350);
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

export function lastGroup(): string | null {
  try {
    return localStorage.getItem("app-pari:last-group");
  } catch {
    return null;
  }
}

export function rememberGroup(id: string) {
  try {
    localStorage.setItem("app-pari:last-group", id);
  } catch {
    /* stockage indisponible : sans importance */
  }
}

export function pendingInvite(code?: string | null): string | null {
  try {
    if (code !== undefined) {
      if (code) localStorage.setItem("app-pari:invite", code);
      else localStorage.removeItem("app-pari:invite");
      return code ?? null;
    }
    return localStorage.getItem("app-pari:invite");
  } catch {
    return code ?? null;
  }
}
