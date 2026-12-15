// Données de contexte d'un match (stats, face-à-face, absents) : lecture des réponses de la source
// (API-Football) et mise en forme. Fonctions pures, sans réseau, donc testables.

export type TeamStats = {
  form: string | null; // ex. « WDLLW », du plus ancien au plus récent
  played: number | null;
  wins: number | null; draws: number | null; losses: number | null;
  gf: number | null; ga: number | null; // buts marqués / encaissés par match (toutes compétitions de la ligue)
  venue: "home" | "away";
  venue_played: number | null;
  venue_gf: number | null; venue_ga: number | null; // idem, uniquement à domicile (ou à l'extérieur)
  clean_sheets_pct: number | null; // matchs sans but encaissé, sur le même lieu
  failed_to_score_pct: number | null; // matchs sans marquer, sur le même lieu
  formation: string | null; // schéma le plus utilisé
};

export type Absence = {
  name: string;
  position: string | null; // Gardien, Défenseur, Milieu, Attaquant
  status: "Blessé" | "Suspendu" | "Incertain";
  reason: string | null;
  role: "titulaire" | "rotation" | "peu utilisé" | null; // poids habituel dans l'équipe
  starts: number | null;
  apps: number | null;
};

export type H2H = {
  n: number; home_wins: number; draws: number; away_wins: number; avg_goals: number | null;
  last: { date: string; home: string; away: string; score: string }[];
};

export type MatchContext = {
  fixture_id: number;
  source: "gemini-search";
  at: string;
  home: TeamStats | null;
  away: TeamStats | null;
  h2h: H2H | null;
  absences: { home: Absence[]; away: Absence[] } | null; // null = donnée indisponible (≠ aucun absent)
};

const num = (x: unknown): number | null => {
  const n = typeof x === "string" ? parseFloat(x) : typeof x === "number" ? x : NaN;
  return Number.isFinite(n) ? n : null;
};
const pct = (a: unknown, b: unknown): number | null => {
  const x = num(a), y = num(b);
  return x === null || !y ? null : Math.round((x / y) * 100);
};

// ---------- Rapprochement des noms d'équipes (le catalogue et la source n'écrivent pas pareil) ----------
const STOP = new Set(["fc", "cf", "afc", "sc", "ac", "as", "ssc", "cd", "ud", "sv", "fk", "sk", "bk", "if", "de", "la", "le", "el", "the", "club", "calcio", "1"]);
export function nameTokens(n: string): string[] {
  const t = n.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const kept = t.filter((w) => !STOP.has(w));
  return kept.length ? kept : t;
}
export function sameTeam(a: string, b: string): boolean {
  const x = nameTokens(a), y = nameTokens(b);
  if (!x.length || !y.length) return false;
  if (x.join(" ") === y.join(" ")) return true;
  const sx = new Set(x), sy = new Set(y);
  const inter = [...sx].filter((w) => sy.has(w)).length;
  if (inter === sx.size || inter === sy.size) return true; // « Ajax » ⊂ « Ajax Amsterdam »
  return inter / new Set([...sx, ...sy]).size >= 0.6;
}

export type FixtureRef = { id: number; ts: number; h: { id: number; name: string }; a: { id: number; name: string }; league: { id: number; season: number; name: string } };

export function slimFixtures(resp: any[]): FixtureRef[] {
  return (resp ?? []).map((f) => ({
    id: f?.fixture?.id, ts: Date.parse(f?.fixture?.date), h: { id: f?.teams?.home?.id, name: String(f?.teams?.home?.name ?? "") },
    a: { id: f?.teams?.away?.id, name: String(f?.teams?.away?.name ?? "") },
    league: { id: f?.league?.id, season: f?.league?.season, name: String(f?.league?.name ?? "") },
  })).filter((f) => f.id && f.h.id && f.a.id && Number.isFinite(f.ts));
}

export function findFixture(list: FixtureRef[], home: string, away: string, kickoffISO: string): FixtureRef | null {
  const t = Date.parse(kickoffISO);
  const cands = list.filter((f) => Math.abs(f.ts - t) <= 3 * 3600000 && sameTeam(f.h.name, home) && sameTeam(f.a.name, away));
  return cands.length === 1 ? cands[0] : cands.sort((p, q) => Math.abs(p.ts - t) - Math.abs(q.ts - t))[0] ?? null;
}

// ---------- Stats d'une équipe (endpoint teams/statistics) ----------
export function parseTeamStats(resp: any, venue: "home" | "away"): TeamStats | null {
  const r = resp?.response ?? resp;
  if (!r || typeof r !== "object" || !r.fixtures) return null;
  const pl = r.fixtures?.played ?? {};
  const vPlayed = num(pl[venue]);
  const lineups = Array.isArray(r.lineups) ? [...r.lineups].sort((a: any, b: any) => (b?.played ?? 0) - (a?.played ?? 0)) : [];
  return {
    form: typeof r.form === "string" && r.form ? r.form.slice(-6) : null,
    played: num(pl.total),
    wins: num(r.fixtures?.wins?.total), draws: num(r.fixtures?.draws?.total), losses: num(r.fixtures?.loses?.total),
    gf: num(r.goals?.for?.average?.total), ga: num(r.goals?.against?.average?.total),
    venue, venue_played: vPlayed,
    venue_gf: num(r.goals?.for?.average?.[venue]), venue_ga: num(r.goals?.against?.average?.[venue]),
    clean_sheets_pct: pct(r.clean_sheet?.[venue], vPlayed),
    failed_to_score_pct: pct(r.failed_to_score?.[venue], vPlayed),
    formation: lineups[0]?.formation ?? null,
  };
}

// ---------- Face-à-face (endpoint fixtures/headtohead), vu depuis l'équipe à domicile ----------
export function parseH2H(resp: any[], homeId: number): H2H | null {
  const rows = (resp ?? []).filter((f) => f?.goals?.home != null && f?.goals?.away != null);
  if (!rows.length) return null;
  let hw = 0, d = 0, aw = 0, goals = 0;
  const last = rows
    .sort((a, b) => Date.parse(b.fixture?.date) - Date.parse(a.fixture?.date))
    .slice(0, 6)
    .map((f) => {
      const gh = f.goals.home, ga = f.goals.away;
      const homeIsOurHome = f.teams?.home?.id === homeId;
      const ours = homeIsOurHome ? gh : ga, theirs = homeIsOurHome ? ga : gh;
      if (ours > theirs) hw++; else if (ours < theirs) aw++; else d++;
      goals += gh + ga;
      return { date: String(f.fixture?.date ?? "").slice(0, 10), home: String(f.teams?.home?.name ?? ""), away: String(f.teams?.away?.name ?? ""), score: `${gh}-${ga}` };
    });
  return { n: last.length, home_wins: hw, draws: d, away_wins: aw, avg_goals: Math.round((goals / last.length) * 10) / 10, last };
}

// ---------- Absents (endpoint injuries) ----------
const REASONS: [RegExp, string][] = [
  [/knee/i, "genou"], [/ankle/i, "cheville"], [/hamstring/i, "ischio-jambiers"], [/thigh/i, "cuisse"], [/calf/i, "mollet"],
  [/groin/i, "aine"], [/back/i, "dos"], [/foot|toe/i, "pied"], [/shoulder/i, "épaule"], [/hip/i, "hanche"], [/achilles/i, "tendon d'Achille"],
  [/concussion/i, "commotion"], [/ligament/i, "ligaments"], [/fracture|broken/i, "fracture"], [/muscle|muscular/i, "musculaire"],
  [/ill|virus|flu/i, "maladie"], [/knock/i, "coup"], [/surgery|operation/i, "opération"], [/rest/i, "repos"], [/personal/i, "raisons personnelles"],
  [/red card/i, "carton rouge"], [/yellow/i, "accumulation de cartons"], [/suspen/i, "suspension"], [/coach/i, "choix du coach"], [/inj/i, "blessure"],
];
export function reasonFr(r: unknown): string | null {
  const s = String(r ?? "").trim();
  if (!s) return null;
  for (const [re, fr] of REASONS) if (re.test(s)) return fr;
  return s.toLowerCase().slice(0, 40);
}
export function positionFr(p: unknown): string | null {
  const s = String(p ?? "").toLowerCase();
  return s.startsWith("goal") ? "Gardien" : s.startsWith("def") ? "Défenseur" : s.startsWith("mid") ? "Milieu" : s.startsWith("att") || s.startsWith("for") ? "Attaquant" : null;
}

export type RawAbsent = { id: number; name: string; teamId: number; status: Absence["status"]; reason: string | null };
export function parseInjuries(resp: any[]): RawAbsent[] {
  const seen = new Set<number>();
  const out: RawAbsent[] = [];
  for (const x of resp ?? []) {
    const id = x?.player?.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const reason = String(x?.player?.reason ?? "");
    const type = String(x?.player?.type ?? "");
    const status: Absence["status"] = /suspen|red card|yellow/i.test(reason) ? "Suspendu" : /question|doubt/i.test(type) ? "Incertain" : "Blessé";
    out.push({ id, name: String(x?.player?.name ?? "?"), teamId: x?.team?.id, status, reason: reasonFr(reason) });
  }
  return out;
}

// Poids du joueur dans son équipe : titularisations / matchs joués de l'équipe (endpoint players)
export function playerRole(resp: any[], teamId: number, leagueId: number, teamPlayed: number | null): { position: string | null; starts: number | null; apps: number | null; role: Absence["role"] } {
  const p = resp?.[0];
  const stats: any[] = (p?.statistics ?? []).filter((s: any) => s?.team?.id === teamId);
  if (!stats.length) return { position: null, starts: null, apps: null, role: null };
  const inLeague = stats.filter((s) => s?.league?.id === leagueId);
  const use = inLeague.length ? inLeague : stats;
  const starts = use.reduce((n, s) => n + (num(s?.games?.lineups) ?? 0), 0);
  const apps = use.reduce((n, s) => n + (num(s?.games?.appearences) ?? 0), 0);
  const position = positionFr(use[0]?.games?.position);
  const base = inLeague.length && teamPlayed ? teamPlayed : null;
  let role: Absence["role"] = null;
  if (base) role = starts / base >= 0.6 ? "titulaire" : starts / base >= 0.25 ? "rotation" : "peu utilisé";
  else if (apps > 0) role = starts / apps >= 0.7 ? "titulaire" : starts / apps >= 0.3 ? "rotation" : "peu utilisé";
  return { position, starts, apps, role };
}

// ---------- Texte donné à l'IA ----------
const f1 = (x: number | null) => (x === null ? "?" : x.toFixed(2).replace(/\.?0+$/, ""));
export function contextFacts(ctx: MatchContext | null, home: string, away: string, why?: string): string {
  if (!ctx) return `Statistiques détaillées, face-à-face et absents : données indisponibles${why ? ` (${why})` : ""}. Ne suppose rien sur les blessés.`;
  const lines: string[] = [];
  const team = (t: TeamStats | null, name: string) => {
    if (!t) return;
    const where = t.venue === "home" ? "à domicile" : "à l'extérieur";
    lines.push(
      `Stats ${name} : ${t.played ?? "?"} matchs (${t.wins ?? "?"}V ${t.draws ?? "?"}N ${t.losses ?? "?"}D), ${f1(t.gf)} but(s) marqué(s) et ${f1(t.ga)} encaissé(s) par match ; ${where} (${t.venue_played ?? "?"} matchs) : ${f1(t.venue_gf)} marqué(s), ${f1(t.venue_ga)} encaissé(s), ${t.clean_sheets_pct ?? "?"} % sans encaisser, ${t.failed_to_score_pct ?? "?"} % sans marquer${t.formation ? `, schéma habituel ${t.formation}` : ""}.`,
    );
  };
  team(ctx.home, home);
  team(ctx.away, away);
  if (ctx.h2h) lines.push(`Face-à-face (${ctx.h2h.n} derniers) : ${home} ${ctx.h2h.home_wins} victoire(s), ${ctx.h2h.draws} nul(s), ${away} ${ctx.h2h.away_wins} victoire(s), ${ctx.h2h.avg_goals ?? "?"} buts par match.`);
  if (ctx.absences) {
    const side = (list: Absence[], name: string) =>
      list.length
        ? `${name} : ` + list.map((a) => `${a.name} (${[a.position, a.status + (a.reason ? ` – ${a.reason}` : ""), a.role ? `${a.role}${a.starts !== null ? `, ${a.starts} titularisations` : ""}` : null].filter(Boolean).join(", ")})`).join(" ; ")
        : `${name} : aucun absent signalé`;
    lines.push(`Absents (source de données) — ${side(ctx.absences.home, home)}. ${side(ctx.absences.away, away)}.`);
  } else lines.push("Absents : donnée indisponible. Ne suppose rien sur les blessés.");
  return lines.join("\n");
}

// ---------- Lecture de la réponse de Gemini (recherche Google) : tout est validé, rien n'est supposé ----------
const str = (x: unknown, n = 60): string | null => { const s = String(x ?? "").trim(); return s ? s.slice(0, n) : null; };
const rng = (x: unknown, max: number): number | null => { const n = num(x); return n !== null && n >= 0 && n <= max ? n : null; };
function teamFrom(o: any, venue: "home" | "away"): TeamStats | null {
  if (!o || typeof o !== "object") return null;
  const form = typeof o.form === "string" ? o.form.toUpperCase().replace(/[^WDL]/g, "").slice(-6) : "";
  const t: TeamStats = {
    form: form || null, played: rng(o.played, 80), wins: rng(o.wins, 80), draws: rng(o.draws, 80), losses: rng(o.losses, 80),
    gf: rng(o.gf, 8), ga: rng(o.ga, 8), venue, venue_played: rng(o.venue_played, 60), venue_gf: rng(o.venue_gf, 8), venue_ga: rng(o.venue_ga, 8),
    clean_sheets_pct: rng(o.clean_sheets_pct, 100), failed_to_score_pct: rng(o.failed_to_score_pct, 100), formation: str(o.formation, 12),
  };
  return Object.entries(t).some(([k, v]) => k !== "venue" && v !== null) ? t : null;
}
function absFrom(list: unknown): Absence[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 8).map((a: any): Absence | null => {
    const name = str(a?.name, 40);
    if (!name) return null;
    const st = String(a?.status ?? "").toLowerCase();
    const status: Absence["status"] = /susp/.test(st) ? "Suspendu" : /incert|doute|dout/.test(st) ? "Incertain" : "Blessé";
    const r = String(a?.role ?? "").toLowerCase();
    const role: Absence["role"] = /titul/.test(r) ? "titulaire" : /rotat/.test(r) ? "rotation" : /peu/.test(r) ? "peu utilisé" : null;
    return { name, position: positionFr(a?.position) ?? str(a?.position, 20), status, reason: str(a?.reason, 40), role, starts: null, apps: null };
  }).filter((a): a is Absence => !!a).sort((a, b) => (a.role === "titulaire" ? 0 : a.role === "rotation" ? 1 : 2) - (b.role === "titulaire" ? 0 : b.role === "rotation" ? 1 : 2));
}
export function parseGeminiContext(text: string): MatchContext | null {
  let raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a === -1 || b <= a) return null;
  let o: any;
  try { o = JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
  const h = o?.h2h;
  const last = Array.isArray(h?.last) ? h.last.slice(0, 4).map((m: any) => ({ date: String(m?.date ?? "").slice(0, 10), home: String(m?.home ?? "").slice(0, 40), away: String(m?.away ?? "").slice(0, 40), score: String(m?.score ?? "").slice(0, 7) })).filter((m: any) => m.home && m.away && /^\d+-\d+$/.test(m.score)) : [];
  const n = rng(h?.n, 20);
  const h2h: H2H | null = h && n && [h.home_wins, h.draws, h.away_wins].every((x: unknown) => rng(x, 20) !== null)
    ? { n, home_wins: h.home_wins, draws: h.draws, away_wins: h.away_wins, avg_goals: rng(h.avg_goals, 12), last } : null;
  const ab = o?.absences;
  const absences = ab && typeof ab === "object" && Array.isArray(ab.home) && Array.isArray(ab.away) ? { home: absFrom(ab.home), away: absFrom(ab.away) } : null;
  const home = teamFrom(o?.home, "home"), away = teamFrom(o?.away, "away");
  if (!home && !away && !h2h && !absences) return null;
  return { fixture_id: 0, source: "gemini-search", at: new Date().toISOString(), home, away, h2h, absences };
}
