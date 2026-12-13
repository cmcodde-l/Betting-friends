// Lecture des cotes publiques de Winamax et Betclic (foot uniquement).
// Les deux sites embarquent l'état de leurs pages en JSON :
//   - Winamax : `var PRELOADED_STATE = {...}` (matchs, paris, issues, cotes) ;
//   - Betclic : `<script id="ng-state">` (réponses gRPC du rendu serveur).
// Les deux utilisent l'identifiant Sportradar des matchs, ce qui permet de les rapprocher.
// Fonctions pures (sans réseau) pour pouvoir les tester.

export type BookKey = "winamax_fr" | "betclic_fr";

export type BookOdds = {
  h2h?: { home?: number; draw?: number; away?: number };
  totals?: { point: number; over?: number; under?: number }[];
  btts?: { yes?: number; no?: number };
  double_chance?: Record<string, number>;
};

export type ScrapedMatch = {
  book: BookKey;
  bookId: string;
  sr: string | null; // identifiant Sportradar
  home: string;
  away: string;
  kickoff: string;
  odds: BookOdds;
  tournamentId?: number;
};

export const LEAGUES = [
  { key: "fr_ligue1", label: "Ligue 1", winamax: 4, betclic: 4 },
  { key: "en_premier", label: "Premier League", winamax: 1, betclic: 3 },
  { key: "es_liga", label: "Liga", winamax: 36, betclic: 7 },
  { key: "it_seriea", label: "Serie A", winamax: 33, betclic: 6 },
  { key: "de_bundesliga", label: "Bundesliga", winamax: 42, betclic: 5 },
  { key: "eu_ldc", label: "Ligue des champions", winamax: 151665, betclic: 8 },
  { key: "eu_europa", label: "Ligue Europa", winamax: 10909, betclic: 3453 },
  { key: "eu_conference", label: "Conference League", winamax: 151677, betclic: 28946 },
  { key: "fr_ligue2", label: "Ligue 2", winamax: 19, betclic: 19 },
  { key: "fr_cdf", label: "Coupe de France", winamax: 77, betclic: 36 },
];

const num = (v: unknown): number | undefined => (typeof v === "number" && v >= 1 ? v : undefined);
const low = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// ---------------------------------------------------------------------------
// Winamax
// ---------------------------------------------------------------------------
export function extractWinamaxState(html: string): any | null {
  const m = html.match(/var PRELOADED_STATE = ([\s\S]*?);\s*var BETTING_CONFIGURATION/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function winamaxOutcomes(state: any, betId: string | number) {
  const bet = state?.bets?.[String(betId)];
  return (bet?.outcomes ?? []).map((id: number) => ({
    code: String(state?.outcomes?.[String(id)]?.code ?? ""),
    label: String(state?.outcomes?.[String(id)]?.label ?? ""),
    odd: num(state?.odds?.[String(id)]),
  }));
}

function winamaxH2h(state: any, betId: string | number) {
  const o: BookOdds["h2h"] = {};
  for (const x of winamaxOutcomes(state, betId)) {
    if (x.code === "1") o.home = x.odd;
    else if (x.code.toLowerCase() === "x") o.draw = x.odd;
    else if (x.code === "2") o.away = x.odd;
  }
  return o;
}

// Liste des matchs à venir (page « Football ») avec la cote 1N2
export function winamaxListing(state: any, tournamentIds: number[]): ScrapedMatch[] {
  const out: ScrapedMatch[] = [];
  for (const m of Object.values<any>(state?.matches ?? {})) {
    if (m.sportId !== 1 || !tournamentIds.includes(m.tournamentId)) continue;
    if (!m.competitor1Id || !m.competitor2Id || !m.mainBetId || m.status !== "PREMATCH") continue;
    out.push({
      book: "winamax_fr",
      bookId: String(m.matchId),
      sr: String(m.matchId),
      home: String(m.competitor1Name ?? "").trim(),
      away: String(m.competitor2Name ?? "").trim(),
      kickoff: new Date(Number(m.matchStart) * 1000).toISOString(),
      odds: { h2h: winamaxH2h(state, m.mainBetId) },
      tournamentId: m.tournamentId,
    });
  }
  return out;
}

// Tous les marchés utiles d'un match (page du match)
export function winamaxMatchMarkets(state: any, matchId: string): BookOdds {
  const match = state?.matches?.[matchId];
  const home = low(String(match?.competitor1Name ?? ""));
  const away = low(String(match?.competitor2Name ?? ""));
  const odds: BookOdds = {};
  const totals = new Map<number, { point: number; over?: number; under?: number }>();
  for (const [betId, bet] of Object.entries<any>(state?.bets ?? {})) {
    if (String(bet.matchId) !== String(matchId)) continue;
    const market = String(bet.marketId);
    if (market === "1") odds.h2h = winamaxH2h(state, betId);
    else if (market === "10") {
      const dc: Record<string, number> = {};
      for (const x of winamaxOutcomes(state, betId)) {
        const l = low(x.label);
        const hasDraw = l.includes("nul");
        const key = hasDraw && l.includes(home) ? "1X" : hasDraw && l.includes(away) ? "X2" : !hasDraw ? "12" : null;
        if (key && x.odd) dc[key] = x.odd;
      }
      odds.double_chance = dc;
    } else if (market === "29") {
      const b: BookOdds["btts"] = {};
      for (const x of winamaxOutcomes(state, betId)) {
        if (/^oui/i.test(x.label)) b.yes = x.odd;
        else if (/^non/i.test(x.label)) b.no = x.odd;
      }
      odds.btts = b;
    } else if (market === "18") {
      const point = Number(/total=([\d.]+)/.exec(String(bet.specialBetValue ?? ""))?.[1]);
      if (!Number.isFinite(point) || point % 1 !== 0.5) continue;
      const line = totals.get(point) ?? { point };
      for (const x of winamaxOutcomes(state, betId)) {
        if (/^plus/i.test(x.label)) line.over = x.odd;
        else if (/^moins/i.test(x.label)) line.under = x.odd;
      }
      totals.set(point, line);
    }
  }
  if (totals.size) odds.totals = [...totals.values()].sort((a, b) => a.point - b.point);
  return odds;
}

// ---------------------------------------------------------------------------
// Betclic
// ---------------------------------------------------------------------------
export function extractBetclicState(html: string): any | null {
  const m = html.match(/<script id="ng-state" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function betclicPayloads(state: any): any[] {
  return Object.entries<any>(state ?? {})
    .filter(([k]) => k.startsWith("grpc:"))
    .map(([, v]) => v?.response?.payload)
    .filter(Boolean);
}

// Toutes les sélections { name, odds } contenues dans un marché, quelle que soit sa mise en page
function collectSelections(node: any, out: { name: string; odds: number }[] = []) {
  if (Array.isArray(node)) node.forEach((n) => collectSelections(n, out));
  else if (node && typeof node === "object") {
    if (typeof node.name === "string" && typeof node.odds === "number") out.push({ name: node.name, odds: node.odds });
    for (const [k, v] of Object.entries(node)) if (k !== "name" && typeof v === "object") collectSelections(v, out);
  }
  return out;
}

const isoDate = (s: string) => new Date(String(s).replace(/\.\d+Z$/, "Z")).toISOString();

function betclicSr(match: any): string | null {
  for (const w of match?.widgets ?? []) {
    const ref = w?.widget?.sportradarWidget?.externalMatchRef;
    if (ref) return String(ref);
  }
  return null;
}

function h2hFromSelections(sels: { name: string; odds: number }[], home: string, away: string) {
  const o: BookOdds["h2h"] = {};
  for (const s of sels) {
    const n = low(s.name);
    if (n === low(home)) o.home = num(s.odds);
    else if (n === "nul" || n === "match nul") o.draw = num(s.odds);
    else if (n === low(away)) o.away = num(s.odds);
  }
  if (!o.home && !o.away && sels.length === 3) {
    o.home = num(sels[0].odds);
    o.draw = num(sels[1].odds);
    o.away = num(sels[2].odds);
  }
  return o;
}

const marketName = (m: any) => low(String(m?.name ?? "").replace(/\(t\. reg\)|\(t\. rég\)/gi, "")).replace(/\s+/g, " ").trim();

// Liste des matchs d'une compétition (page de la compétition) avec la cote 1N2
export function betclicListing(state: any): ScrapedMatch[] {
  const out: ScrapedMatch[] = [];
  for (const p of betclicPayloads(state)) {
    for (const m of p.matches ?? []) {
      if (m.isLive || (m.contestants ?? []).length !== 2) continue;
      const home = String(m.contestants[0].name ?? "").trim();
      const away = String(m.contestants[1].name ?? "").trim();
      const market = m.market;
      const h2h = market && marketName(market).startsWith("resultat du match")
        ? h2hFromSelections(collectSelections(market.mainSelections ?? market), home, away)
        : {};
      out.push({
        book: "betclic_fr",
        bookId: String(m.matchId),
        sr: betclicSr(m),
        home,
        away,
        kickoff: isoDate(m.matchDateUtc),
        odds: { h2h },
      });
    }
  }
  return out;
}

// Tous les marchés utiles d'un match (page du match)
export function betclicMatchMarkets(state: any): BookOdds {
  const p = betclicPayloads(state).find((x) => x.match);
  const match = p?.match;
  if (!match) return {};
  const home = String(match.contestants?.[0]?.name ?? "");
  const away = String(match.contestants?.[1]?.name ?? "");
  const markets = [...(match.markets ?? []), ...(match.subCategories ?? []).flatMap((s: any) => s.markets ?? [])];
  const odds: BookOdds = {};
  const totals = new Map<number, { point: number; over?: number; under?: number }>();
  for (const mk of markets) {
    const name = marketName(mk);
    const sels = collectSelections(mk);
    if (name === "resultat du match") odds.h2h = h2hFromSelections(sels, home, away);
    else if (name === "double chance") {
      const dc: Record<string, number> = {};
      for (const s of sels) {
        const n = low(s.name);
        const hasDraw = /\bnul\b/.test(n);
        const key = hasDraw && n.includes(low(home)) ? "1X" : hasDraw && n.includes(low(away)) ? "X2" : !hasDraw ? "12" : null;
        if (key && num(s.odds)) dc[key] = s.odds;
      }
      odds.double_chance = dc;
    } else if (name === "les 2 equipes marquent") {
      const b: BookOdds["btts"] = {};
      for (const s of sels) {
        if (/^oui/i.test(s.name)) b.yes = num(s.odds);
        else if (/^non/i.test(s.name)) b.no = num(s.odds);
      }
      odds.btts = b;
    } else if (name === "nombre total de buts") {
      for (const s of sels) {
        const m = /^([+-])\s*de\s*([\d,.]+)/.exec(s.name.trim());
        if (!m) continue;
        const point = Number(m[2].replace(",", "."));
        if (!Number.isFinite(point) || point % 1 !== 0.5) continue;
        const line = totals.get(point) ?? { point };
        if (m[1] === "+") line.over = num(s.odds);
        else line.under = num(s.odds);
        totals.set(point, line);
      }
    }
  }
  if (totals.size) odds.totals = [...totals.values()].sort((a, b) => a.point - b.point);
  return odds;
}
