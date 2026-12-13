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
const ALIASES: Record<string, string> = {
  "psg": "paris saint germain",
  "paris sg": "paris saint germain",
  "om": "marseille",
  "ol": "lyon",
  "losc": "lille",
  "asse": "saint etienne",
  "st etienne": "saint etienne",
  "man city": "manchester city",
  "man utd": "manchester united",
  "man united": "manchester united",
  "manchester utd": "manchester united",
  "spurs": "tottenham",
  "wolves": "wolverhampton",
  "barcelone": "barcelona",
  "barca": "barcelona",
  "atletico": "atletico madrid",
  "atl madrid": "atletico madrid",
  "seville": "sevilla",
  "betis": "real betis",
  "naples": "napoli",
  "milan ac": "milan",
  "ac milan": "milan",
  "inter milan": "inter",
  "rome": "roma",
  "as rome": "roma",
  "turin": "torino",
  "genes": "genoa",
  "lazio rome": "lazio",
  "bayern munich": "bayern munchen",
  "bayern": "bayern munchen",
  "dortmund": "borussia dortmund",
  "monchengladbach": "borussia monchengladbach",
  "gladbach": "borussia monchengladbach",
  "leverkusen": "bayer leverkusen",
  "cologne": "koln",
  "breme": "werder bremen",
  "francfort": "eintracht frankfurt",
  "mayence": "mainz",
  "lisbonne": "sporting cp",
  "benfica lisbonne": "benfica",
  "porto": "fc porto",
  "bruges": "club brugge",
  "anderlecht": "anderlecht",
  "ajax amsterdam": "ajax",
  "psv": "psv eindhoven",
  "angleterre": "england",
  "allemagne": "germany",
  "espagne": "spain",
  "italie": "italy",
  "belgique": "belgium",
  "pays bas": "netherlands",
  "suisse": "switzerland",
  "bresil": "brazil",
  "argentine": "argentina",
  "etats unis": "usa",
  "maroc": "morocco",
  "algerie": "algeria",
  "tunisie": "tunisia",
  "croatie": "croatia",
  "ecosse": "scotland",
  "irlande": "ireland",
  "pays de galles": "wales",
  "danemark": "denmark",
  "suede": "sweden",
  "norvege": "norway",
  "autriche": "austria",
  "pologne": "poland",
  "turquie": "turkey",
  "grece": "greece",
  "senegal": "senegal",
  "cote d ivoire": "ivory coast",
  "japon": "japan",
  "coree du sud": "south korea",
  "mexique": "mexico",
  "colombie": "colombia",
  "uruguay": "uruguay",
};

const STOPWORDS = new Set([
  "fc", "cf", "sc", "ac", "as", "afc", "ssc", "us", "rc", "ogc", "sco", "sv", "vfb", "vfl", "tsg", "fsv",
  "stade", "olympique", "de", "la", "le", "les", "club", "calcio", "1", "04", "05", "1899", "1846", "1909",
  "hotspur", "albion", "and", "cd", "ud", "sd", "rcd", "ca", "sl", "fk", "nk", "bk", "if", "aj", "aja", "esp",
]);

export function normalizeTeam(name: string): string {
  let s = (name ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (ALIASES[s]) s = ALIASES[s];
  const tokens = s.split(" ").filter((t) => t && !STOPWORDS.has(t));
  const joined = tokens.join(" ");
  return ALIASES[joined] ?? joined;
}

function similarity(a: string, b: string): number {
  const na = normalizeTeam(a);
  const nb = normalizeTeam(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter++;
    else if (t.length >= 4 && [...tb].some((u) => u.length >= 4 && (u.startsWith(t) || t.startsWith(u)))) inter += 0.8;
  }
  return inter / Math.max(ta.size, tb.size);
}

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
