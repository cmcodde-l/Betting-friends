// Lecture des cotes 1N2 publiques de Winamax, Betclic et Unibet (football uniquement).
// Chaque site embarque ses données dans ses pages :
//   - Winamax : `var PRELOADED_STATE = {...}` (tous les matchs de foot sur une seule page) ;
//   - Betclic : `<script id="ng-state">` (une page par compétition) ;
//   - Unibet  : JSON-LD des matchs + cotes affichées dans le HTML (une page par compétition).
// Fonctions pures (sans réseau) pour pouvoir les tester sur des extraits réels.

export type Book = "winamax_fr" | "betclic_fr" | "unibet_fr";
export const BOOKS: Book[] = ["winamax_fr", "betclic_fr", "unibet_fr"];

// Cotes 1N2 : "1" = victoire de l'équipe à domicile, "X" = nul, "2" = victoire de l'équipe à l'extérieur
export type H2H = { "1": number; X: number; "2": number };

export type Listed = {
  book: Book;
  bookId: string;
  sr: string | null; // identifiant Sportradar (Winamax, Betclic)
  home: string;
  away: string;
  kickoff: string; // ISO UTC
  league: string;
  country: string;
  h2h: H2H;
  // Winamax uniquement : 5 derniers matchs (W/D/L) et classement
  homeForm?: string | null;
  awayForm?: string | null;
  homeRank?: number | null;
  awayRank?: number | null;
};

// Match en cours ou terminé (Winamax) : sert au direct et au règlement des tickets
export type MatchState = {
  wid: string;
  status: "live" | "ended";
  score: string | null; // "2-1"
  minute: number | null;
  ft_home: number | null; // score à 90 minutes (fin du temps réglementaire)
  ft_away: number | null;
};

export type Competition = { id: string; name: string; country: string; url: string };

const odd = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 1 ? n : undefined;
};
const full = (o: { "1"?: number; X?: number; "2"?: number }): o is H2H => !!(o["1"] && o.X && o["2"]);
export const plain = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const slugify = (s: string) =>
  plain(s).replace(/['’.]/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

// Heure locale de Paris ("2026-12-14T21:00:00") → ISO UTC
export function parisToUtc(local: string): string {
  const asUtc = new Date(local.slice(0, 19) + "Z");
  const paris = asUtc.toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T");
  const offset = new Date(paris + "Z").getTime() - asUtc.getTime();
  return new Date(asUtc.getTime() - offset).toISOString();
}

// ---------------------------------------------------------------------------
// Winamax : une seule page contient tous les matchs de foot à venir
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

export function winamaxListing(state: any): Listed[] {
  const out: Listed[] = [];
  for (const m of Object.values<any>(state?.matches ?? {})) {
    if (m.sportId !== 1 || m.status !== "PREMATCH" || !m.competitor1Id || !m.competitor2Id || !m.mainBetId) continue;
    const bet = state?.bets?.[String(m.mainBetId)];
    const o: { "1"?: number; X?: number; "2"?: number } = {};
    for (const id of bet?.outcomes ?? []) {
      const code = String(state?.outcomes?.[String(id)]?.code ?? "").toUpperCase();
      if (code === "1" || code === "X" || code === "2") o[code] = odd(state?.odds?.[String(id)]);
    }
    if (!full(o)) continue;
    out.push({
      book: "winamax_fr",
      bookId: String(m.matchId),
      sr: String(m.matchId),
      home: String(m.competitor1Name ?? "").trim(),
      away: String(m.competitor2Name ?? "").trim(),
      kickoff: new Date(Number(m.matchStart) * 1000).toISOString(),
      league: String(state?.tournaments?.[String(m.tournamentId)]?.tournamentName ?? "").replace(/®/g, "").trim(),
      country: String(state?.categories?.[String(m.categoryId)]?.categoryName ?? "").trim(),
      h2h: o,
      homeForm: /^[WDL]{1,10}$/.test(m.competitor1LastMatches ?? "") ? m.competitor1LastMatches : null,
      awayForm: /^[WDL]{1,10}$/.test(m.competitor2LastMatches ?? "") ? m.competitor2LastMatches : null,
      homeRank: Number.isInteger(m.competitor1Ranking) ? m.competitor1Ranking : null,
      awayRank: Number.isInteger(m.competitor2Ranking) ? m.competitor2Ranking : null,
    });
  }
  return out;
}

const pair = (s: unknown): [number, number] | null => {
  const m = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(String(s ?? ""));
  return m ? [Number(m[1]), Number(m[2])] : null;
};

// Matchs de foot en direct ou terminés. Le score à 90 minutes = somme des deux mi-temps
// (setScores "1:0 - 1:1"), sans prolongation ni tirs au but.
export function winamaxStates(state: any): MatchState[] {
  const out: MatchState[] = [];
  for (const m of Object.values<any>(state?.matches ?? {})) {
    if (m.sportId !== 1 || (m.status !== "LIVE" && m.status !== "ENDED")) continue;
    const score = pair(m.score);
    const halves = String(m.setScores ?? "").split("-").map(pair);
    const ended = m.status === "ENDED";
    let ft: [number, number] | null = null;
    if (ended && halves.length >= 2 && halves[0] && halves[1]) ft = [halves[0][0] + halves[1][0], halves[0][1] + halves[1][1]];
    else if (ended && score && halves.length <= 1) ft = score;
    out.push({
      wid: String(m.matchId),
      status: ended ? "ended" : "live",
      score: score ? `${score[0]}-${score[1]}` : null,
      minute: !ended && Number.isFinite(Number(m.matchtime)) ? Number(m.matchtime) : null,
      ft_home: ft ? ft[0] : null,
      ft_away: ft ? ft[1] : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Betclic : la page Football liste les compétitions, chaque compétition ses matchs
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

export function betclicCompetitions(state: any): Competition[] {
  const out = new Map<string, Competition>();
  for (const p of betclicPayloads(state)) {
    for (const sport of p.sports ?? []) {
      for (const country of sport.countries ?? []) {
        for (const c of country.competitions ?? []) {
          if (c.sportCode !== "football" || c.isMultiCompetition || !c.competitionId) continue;
          const id = String(c.competitionId);
          out.set(id, {
            id,
            name: String(c.competitionName ?? "").trim(),
            country: String(country.name ?? "").trim(),
            url: `https://www.betclic.fr/football-s1/x-c${id}`,
          });
        }
      }
    }
  }
  return [...out.values()];
}

function collectSelections(node: any, out: { name: string; odds: number }[] = []) {
  if (Array.isArray(node)) node.forEach((n) => collectSelections(n, out));
  else if (node && typeof node === "object") {
    if (typeof node.name === "string" && typeof node.odds === "number") out.push({ name: node.name, odds: node.odds });
    for (const [k, v] of Object.entries(node)) if (k !== "name" && typeof v === "object") collectSelections(v, out);
  }
  return out;
}

const isoDate = (s: string) => new Date(String(s).replace(/\.\d+Z$/, "Z")).toISOString();

export function betclicListing(state: any, comp?: Pick<Competition, "name" | "country">): Listed[] {
  const out: Listed[] = [];
  for (const p of betclicPayloads(state)) {
    for (const m of p.matches ?? []) {
      if (m.isLive || (m.contestants ?? []).length !== 2) continue;
      const home = String(m.contestants[0].name ?? "").trim();
      const away = String(m.contestants[1].name ?? "").trim();
      if (!m.market || !plain(String(m.market.name ?? "")).startsWith("resultat du match")) continue;
      const sels = collectSelections(m.market.mainSelections ?? m.market);
      const o: { "1"?: number; X?: number; "2"?: number } = {};
      for (const s of sels) {
        const n = plain(s.name);
        if (n === plain(home)) o["1"] = odd(s.odds);
        else if (n === "nul" || n === "match nul") o.X = odd(s.odds);
        else if (n === plain(away)) o["2"] = odd(s.odds);
      }
      if (!full(o) && sels.length === 3) Object.assign(o, { "1": odd(sels[0].odds), X: odd(sels[1].odds), "2": odd(sels[2].odds) });
      if (!full(o)) continue;
      let sr: string | null = null;
      for (const w of m.widgets ?? []) sr ??= w?.widget?.sportradarWidget?.externalMatchRef ? String(w.widget.sportradarWidget.externalMatchRef) : null;
      out.push({
        book: "betclic_fr",
        bookId: String(m.matchId),
        sr,
        home,
        away,
        kickoff: isoDate(m.matchDateUtc),
        league: comp?.name ?? "",
        country: comp?.country ?? "",
        h2h: o,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Unibet : la page Football donne l'arbre des compétitions, chaque compétition ses matchs
// ---------------------------------------------------------------------------
export function extractUnibetState(html: string): any | null {
  const m = html.match(/<script id="serverApp-state" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

export function unibetCompetitions(state: any): Competition[] {
  const foot = (state?.Ept?.ept ?? []).find((s: any) => String(s.id) === "240" || s.code === "FOOT");
  const out: Competition[] = [];
  for (const country of foot?.path ?? []) {
    for (const c of country.path ?? []) {
      if (!c.count) continue;
      const cs = slugify(String(country.desc ?? "")), ls = slugify(String(c.desc ?? ""));
      if (!cs || !ls) continue;
      out.push({
        id: `${cs}/${ls}`,
        name: String(c.desc).trim(),
        country: String(country.desc).trim(),
        url: `https://www.unibet.fr/paris-football/${cs}/${ls}`,
      });
    }
  }
  return out;
}

export function unibetListing(html: string, country = ""): Listed[] {
  // Dates et équipes : JSON-LD des matchs (heure de Paris, sans fuseau)
  const ldRaw = html.match(/<script id="sport-main-jsonLd" type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  const info = new Map<string, { start: string; home: string; away: string; league: string }>();
  try {
    for (const e of ldRaw ? JSON.parse(ldRaw) : []) {
      const id = /\/(\d+)\/[^/]+$/.exec(String(e?.url ?? ""))?.[1];
      if (!id || e?.["@type"] !== "SportsEvent" || !e.startDate) continue;
      info.set(id, {
        start: String(e.startDate),
        home: String(e.homeTeam?.name ?? ""),
        away: String(e.awayTeam?.name ?? ""),
        league: String(e.superEvent?.name ?? ""),
      });
    }
  } catch {
    // JSON-LD illisible : aucun match
  }

  // Cotes : les 3 issues (équipe 1, N, équipe 2) affichées sous chaque match
  const out: Listed[] = [];
  const seen = new Set<string>();
  const parts = html.split('<a class="psel-event__link"').slice(1);
  for (const part of parts) {
    const id = /href="[^"]*\/(\d+)\/[^"/]+"/.exec(part)?.[1];
    if (!id || seen.has(id)) continue;
    const meta = info.get(id);
    if (!meta) continue;
    const labels = [...part.matchAll(/psel-outcome__label">([^<]*)</g)].map((x) => decode(x[1]));
    const values = [...part.matchAll(/psel-outcome__data">([^<]*)</g)].map((x) => odd(decode(x[1])));
    if (labels.length < 3 || values.length < 3 || labels[1] !== "N") continue;
    const o = { "1": values[0], X: values[1], "2": values[2] };
    if (!full(o)) continue;
    const names = [...part.matchAll(/psel-opponent__name">([^<]*)</g)].map((x) => decode(x[1]));
    seen.add(id);
    out.push({
      book: "unibet_fr",
      bookId: id,
      sr: null,
      home: meta.home || names[0] || "",
      away: meta.away || names[1] || "",
      kickoff: parisToUtc(meta.start),
      league: meta.league,
      country,
      h2h: o,
    });
  }
  return out;
}
