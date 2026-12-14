// Accès à API-Football (v3) + cache des matchs dans la table public.fixtures.
import { admin } from "./http.ts";

const BASE = "https://v3.football.api-sports.io";

// Championnats mis en avant dans l'app (identifiants API-Football)
export const POPULAR_LEAGUES = [61, 62, 66, 39, 140, 135, 78, 2, 3, 848, 1, 4, 5, 94, 88, 144];

export const FINAL_STATUSES = ["FT", "AET", "PEN"];
export const VOID_STATUSES = ["CANC", "ABD", "AWD", "WO"];
export const LIVE_STATUSES = ["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"];

export function hasFootballKey(): boolean {
  return !!Deno.env.get("API_FOOTBALL_KEY");
}

export async function af(path: string, params: Record<string, string | number>) {
  const key = Deno.env.get("API_FOOTBALL_KEY");
  if (!key) throw new Error("Clé API-Football absente (secret API_FOOTBALL_KEY)");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { "x-apisports-key": key } });
  const body = await res.json().catch(() => ({}));
  const errs = body?.errors;
  if (!res.ok || (errs && Object.keys(errs).length > 0)) {
    throw new Error("API-Football : " + JSON.stringify(errs ?? res.status));
  }
  const remaining = res.headers.get("x-ratelimit-requests-remaining");
  if (remaining !== null) quota.remaining = Number(remaining);
  return (body.response ?? []) as any[];
}

// Requêtes restantes aujourd'hui (d'après le dernier appel)
export const quota: { remaining: number | null } = { remaining: null };

function compactEvents(events: any[] | undefined) {
  if (!Array.isArray(events)) return undefined;
  return events
    .filter((e) => e.type === "Goal" || (e.type === "Card" && /red/i.test(e.detail ?? "")) || e.type === "Var")
    .map((e) => ({
      min: e.time?.elapsed ?? null,
      extra: e.time?.extra ?? null,
      team_id: e.team?.id ?? null,
      type: e.type,
      detail: e.detail ?? null,
      player: e.player?.name ?? null,
    }));
}

export function mapFixture(r: any): Record<string, unknown> {
  const row: Record<string, unknown> = {
    id: r.fixture.id,
    kickoff: r.fixture.date,
    status: r.fixture.status?.short ?? "NS",
    elapsed: r.fixture.status?.elapsed ?? null,
    league_id: r.league?.id ?? null,
    league_name: r.league?.name ?? null,
    league_country: r.league?.country ?? null,
    league_logo: r.league?.logo ?? null,
    home_id: r.teams?.home?.id ?? null,
    home_name: r.teams?.home?.name ?? "?",
    home_logo: r.teams?.home?.logo ?? null,
    away_id: r.teams?.away?.id ?? null,
    away_name: r.teams?.away?.name ?? "?",
    away_logo: r.teams?.away?.logo ?? null,
    home_goals: r.goals?.home ?? null,
    away_goals: r.goals?.away ?? null,
    ft_home: r.score?.fulltime?.home ?? null,
    ft_away: r.score?.fulltime?.away ?? null,
    updated_at: new Date().toISOString(),
  };
  const ev = compactEvents(r.events);
  if (ev) row.events = ev;
  return row;
}

export async function upsertFixtures(rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("fixtures").upsert(rows.slice(i, i + 500));
    if (error) throw new Error("Cache des matchs : " + error.message);
  }
}

// Bornes d'une journée à Paris, en ISO UTC
export function parisDayRange(day: string): [string, string] {
  // Décalage de Paris ce jour-là (heure d'hiver/été)
  const probe = new Date(day + "T12:00:00Z");
  const parisNoon = new Date(probe.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  const utcNoon = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  const offsetMs = parisNoon.getTime() - utcNoon.getTime();
  const start = new Date(new Date(day + "T00:00:00Z").getTime() - offsetMs);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return [start.toISOString(), end.toISOString()];
}

export function todayParis(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
}

// Charge (au plus toutes les 6 h) la liste des matchs d'une journée
export async function ensureDay(day: string): Promise<void> {
  if (!hasFootballKey()) return;
  const { data } = await admin.from("fixture_days").select("fetched_at").eq("day", day).maybeSingle();
  const isPast = day < todayParis();
  if (data) {
    const age = Date.now() - new Date(data.fetched_at).getTime();
    if (isPast || age < 6 * 3600 * 1000) return;
  }
  const list = await af("/fixtures", { date: day, timezone: "Europe/Paris" });
  await upsertFixtures(list.map(mapFixture));
  await admin.from("fixture_days").upsert({ day, fetched_at: new Date().toISOString() });
}

// ---------------------------------------------------------------------------
// Rapprochement « nom d'équipe sur le ticket » ↔ match API-Football
// ---------------------------------------------------------------------------
import { normalizeTeam, similarity } from "./teams.ts";
export { normalizeTeam, similarity };

export function splitEventLabel(label: string): [string, string] | null {
  const parts = (label ?? "").split(/\s+(?:-|–|—|vs\.?|v)\s+/i);
  return parts.length === 2 ? [parts[0].trim(), parts[1].trim()] : null;
}

export type FixtureCandidate = { fixture: any; score: number };

export function rankFixtures(home: string, away: string, fixtures: any[]): FixtureCandidate[] {
  return fixtures
    .map((f) => {
      const direct = (similarity(home, f.home_name) + similarity(away, f.away_name)) / 2;
      const swapped = ((similarity(home, f.away_name) + similarity(away, f.home_name)) / 2) * 0.85;
      return { fixture: f, score: Math.max(direct, swapped) };
    })
    .filter((c) => c.score >= 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}

export async function fixturesForDay(day: string): Promise<any[]> {
  const [start, end] = parisDayRange(day);
  const out: any[] = [];
  // L'API renvoie au plus 1000 lignes par requête : on pagine (un samedi peut dépasser 1000 matchs)
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await admin
      .from("fixtures")
      .select("*")
      .gte("kickoff", start)
      .lt("kickoff", end)
      .order("kickoff")
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
