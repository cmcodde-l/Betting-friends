// Fusion des matchs des trois bookmakers : un match = une ligne de odds_events,
// avec la cote 1N2 de chaque bookmaker qui le propose.
// Rapprochement : identifiant du bookmaker, puis identifiant Sportradar (Winamax, Betclic),
// puis équipes + coup d'envoi (Unibet n'expose pas d'identifiant commun).
import { type Book, type Listed, plain } from "./bookies.ts";
import { normalizeTeam, similarity, variantOf } from "./teams.ts";

export type EventRow = {
  id: string;
  sport_key: string;
  league: string | null;
  country: string | null;
  commence_time: string;
  home_team: string;
  away_team: string;
  odds: Record<string, { "1": number; X: number; "2": number }>;
  books_at: Record<string, string>;
  winamax_id: string | null;
  betclic_id: string | null;
  unibet_id: string | null;
  sr_id: string | null;
  search: string;
  home_form?: string | null;
  away_form?: string | null;
  home_rank?: number | null;
  away_rank?: number | null;
  updated_at?: string;
};

export const BOOK_COL: Record<Book, "winamax_id" | "betclic_id" | "unibet_id"> = {
  winamax_fr: "winamax_id",
  betclic_fr: "betclic_id",
  unibet_fr: "unibet_id",
};
const PREFIX: Record<Book, string> = { winamax_fr: "wm", betclic_fr: "bc", unibet_fr: "ub" };
const WINDOW = 20 * 60000; // écart de coup d'envoi toléré entre deux bookmakers

export const searchText = (r: Pick<EventRow, "home_team" | "away_team" | "league" | "country">) =>
  plain([r.home_team, r.away_team, r.league, r.country].filter(Boolean).join(" "));

// Score de ressemblance entre deux affiches (0 à 1). Une équipe ne joue qu'un match à la fois :
// au même horaire, une équipe reconnue suffit si l'autre ressemble un peu (ou si l'heure est identique).
export function teamScore(a: { home: string; away: string }, b: { home: string; away: string }, sameMinute = false): number {
  if (variantOf(a.home) !== variantOf(b.home) || variantOf(a.away) !== variantOf(b.away)) return 0;
  const h = similarity(a.home, b.home), w = similarity(a.away, b.away);
  const avg = (h + w) / 2;
  if (Math.max(h, w) >= 0.9 && (Math.min(h, w) >= 0.25 || sameMinute)) return Math.max(avg, 0.7);
  return avg;
}

// Ajoute les matchs d'un bookmaker aux lignes existantes ; renvoie les lignes modifiées ou créées.
export function mergeListed(rows: EventRow[], listed: Listed[], now = new Date().toISOString()): EventRow[] {
  const byBook = new Map<string, EventRow>();
  const bySr = new Map<string, EventRow>();
  const buckets = new Map<number, EventRow[]>();
  const bucket = (t: number) => Math.floor(t / WINDOW);
  const index = (r: EventRow) => {
    for (const [book, col] of Object.entries(BOOK_COL)) if (r[col]) byBook.set(`${book}:${r[col]}`, r);
    if (r.sr_id) bySr.set(r.sr_id, r);
    const k = bucket(Date.parse(r.commence_time));
    buckets.set(k, [...(buckets.get(k) ?? []), r]);
  };
  rows.forEach(index);
  const names = new Map<string, string>();
  const norm = (s: string) => names.get(s) ?? (names.set(s, normalizeTeam(s)), names.get(s)!);

  const changed = new Map<string, EventRow>();
  for (const m of listed) {
    const col = BOOK_COL[m.book];
    const t = Date.parse(m.kickoff);
    let row = byBook.get(`${m.book}:${m.bookId}`) ?? (m.sr ? bySr.get(m.sr) : undefined);
    if (!row) {
      // Rapprochement par équipes : même créneau, pas déjà associé à un autre match de ce bookmaker
      let best: EventRow | undefined, score = 0;
      for (const k of [bucket(t) - 1, bucket(t), bucket(t) + 1]) {
        for (const r of buckets.get(k) ?? []) {
          if (r[col] || Math.abs(Date.parse(r.commence_time) - t) > WINDOW) continue;
          if (m.sr && r.sr_id && r.sr_id !== m.sr) continue;
          const s = norm(r.home_team) === norm(m.home) && norm(r.away_team) === norm(m.away)
            ? 1
            : teamScore({ home: r.home_team, away: r.away_team }, m, Math.abs(Date.parse(r.commence_time) - t) <= 60000);
          if (s > score) [best, score] = [r, s];
        }
      }
      if (best && score >= 0.6) row = best;
    }
    if (!row) {
      row = {
        id: m.sr ? `sr:${m.sr}` : `${PREFIX[m.book]}:${m.bookId}`,
        sport_key: "football",
        league: m.league || null,
        country: m.country || null,
        commence_time: m.kickoff,
        home_team: m.home,
        away_team: m.away,
        odds: {},
        books_at: {},
        winamax_id: null,
        betclic_id: null,
        unibet_id: null,
        sr_id: m.sr,
        search: "",
      };
      index(row);
    }
    row.odds = { ...row.odds, [m.book]: m.h2h };
    row.books_at = { ...row.books_at, [m.book]: now };
    if (!row[col]) {
      row[col] = m.bookId;
      byBook.set(`${m.book}:${m.bookId}`, row);
    }
    if (!row.sr_id && m.sr) {
      row.sr_id = m.sr;
      bySr.set(m.sr, row);
    }
    // Winamax fait foi pour l'heure et les noms ; sinon on complète ce qui manque
    if (m.book === "winamax_fr") {
      row.commence_time = m.kickoff;
      row.home_team = m.home;
      row.away_team = m.away;
      if (m.league) row.league = m.league;
      if (m.country) row.country = m.country;
      if (m.homeForm !== undefined) {
        row.home_form = m.homeForm ?? null;
        row.away_form = m.awayForm ?? null;
        row.home_rank = m.homeRank ?? null;
        row.away_rank = m.awayRank ?? null;
      }
    } else {
      row.league ||= m.league || null;
      row.country ||= m.country || null;
    }
    row.search = searchText(row);
    row.updated_at = now;
    changed.set(row.id, row);
  }
  return [...changed.values()];
}
