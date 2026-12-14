// Lecture planifiée (toutes les minutes) des cotes 1N2 de tous les matchs de foot
// chez Winamax, Betclic et Unibet. Chaque appel lit seulement quelques pages :
//   - Winamax : une page contient tout le foot, avec les scores en direct et finaux
//     (relue toutes les 5 min : direct et règlement automatique des tickets) ;
//   - Betclic et Unibet : une page par compétition (relue toutes les 30 min).
// Les listes de compétitions sont relues toutes les 6 h.
import { admin, errorMessage, json, preflight } from "../_shared/http.ts";
import {
  betclicCompetitions, betclicListing, type Book, type Competition, extractBetclicState, extractUnibetState,
  extractWinamaxState, type Listed, unibetCompetitions, unibetListing, winamaxListing, winamaxStates,
} from "../_shared/bookies.ts";
import { type EventRow, mergeListed } from "../_shared/merge.ts";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const PER_RUN = 5; // pages lues par appel
const MIN = 60000;
const EVERY: Record<string, number> = { all: 5 * MIN, index: 6 * 60 * MIN, list: 30 * MIN };
const HORIZON = 45 * 24 * 60 * MIN; // on ne garde que les matchs des 45 prochains jours

type Source = {
  key: string; book: Book; kind: "all" | "index" | "list"; url: string;
  label: string | null; country: string | null; fails: number;
};

class HttpError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`);
  }
}

async function getHtml(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9", Accept: "text/html,application/xhtml+xml" },
    });
    if (!res.ok) throw new HttpError(res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// Lignes existantes autour des dates des matchs lus (pour la fusion)
async function existingRows(list: Listed[]): Promise<EventRow[]> {
  const times = list.map((m) => Date.parse(m.kickoff));
  const from = new Date(Math.min(...times) - 30 * MIN).toISOString();
  const to = new Date(Math.max(...times) + 30 * MIN).toISOString();
  const rows: EventRow[] = [];
  for (let i = 0; i < 20000; i += 1000) {
    const { data, error } = await admin
      .from("odds_events")
      .select("id, sport_key, league, country, commence_time, home_team, away_team, odds, books_at, winamax_id, betclic_id, unibet_id, sr_id, search")
      .gte("commence_time", from)
      .lte("commence_time", to)
      .order("id")
      .range(i, i + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as EventRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function save(list: Listed[]): Promise<number> {
  const now = Date.now();
  const keep = list.filter((m) => {
    const t = Date.parse(m.kickoff);
    return t > now && t < now + HORIZON && m.home && m.away;
  });
  if (keep.length === 0) return 0;
  const changed = mergeListed(await existingRows(keep), keep, new Date().toISOString());
  for (let i = 0; i < changed.length; i += 500) {
    const { error } = await admin.from("odds_events").upsert(changed.slice(i, i + 500));
    if (error) throw new Error(error.message);
  }
  return keep.length;
}

async function saveCompetitions(book: Book, comps: Competition[]) {
  const now = new Date().toISOString();
  const rows = comps.map((c) => ({
    key: `${book === "betclic_fr" ? "betclic" : "unibet"}:${c.id}`,
    book,
    kind: "list",
    url: c.url,
    label: c.name,
    country: c.country,
    seen_at: now,
  }));
  if (rows.length === 0) throw new Error("aucune compétition trouvée");
  // Nouvelles compétitions : lues tout de suite ; les existantes gardent leur calendrier
  const { data: known } = await admin.from("odds_sources").select("key").eq("book", book).eq("kind", "list");
  const old = new Set((known ?? []).map((r: any) => r.key));
  const fresh = rows.filter((r) => !old.has(r.key));
  if (fresh.length) await admin.from("odds_sources").insert(fresh);
  for (const r of rows.filter((r) => old.has(r.key))) {
    await admin.from("odds_sources").update({ seen_at: now, label: r.label, country: r.country, url: r.url, active: true }).eq("key", r.key);
  }
  // Compétitions disparues de la liste : mises de côté
  await admin.from("odds_sources").update({ active: false }).eq("book", book).eq("kind", "list").lt("seen_at", now);
  return rows.length;
}

async function readSource(s: Source): Promise<number> {
  const html = await getHtml(s.url);
  if (s.kind === "all") {
    const state = extractWinamaxState(html);
    if (!state) throw new Error("page Winamax illisible");
    const n = await save(winamaxListing(state));
    const { error } = await admin.rpc("apply_match_states", { p_states: winamaxStates(state) });
    if (error) throw new Error(error.message);
    return n;
  }
  if (s.kind === "index") {
    if (s.book === "betclic_fr") {
      const state = extractBetclicState(html);
      if (!state) throw new Error("page Betclic illisible");
      return await saveCompetitions("betclic_fr", betclicCompetitions(state));
    }
    const state = extractUnibetState(html);
    if (!state) throw new Error("page Unibet illisible");
    return await saveCompetitions("unibet_fr", unibetCompetitions(state));
  }
  const comp = { name: s.label ?? "", country: s.country ?? "" };
  if (s.book === "betclic_fr") {
    const state = extractBetclicState(html);
    if (!state) throw new Error("page Betclic illisible");
    return await save(betclicListing(state, comp));
  }
  return await save(unibetListing(html, comp.country));
}

async function run() {
  const { data: claimed, error } = await admin.rpc("claim_odds_sources", { p_limit: PER_RUN });
  if (error) throw new Error(error.message);
  const sources = (claimed ?? []) as Source[];
  const report: Record<string, string> = {};

  // Les pages « tout le foot » et « listes » passent d'abord, puis les compétitions en parallèle
  const first = sources.filter((s) => s.kind !== "list");
  const lists = sources.filter((s) => s.kind === "list");
  const handle = async (s: Source) => {
    try {
      const n = await readSource(s);
      // Une compétition vide est relue moins souvent
      const wait = s.kind === "list" && n === 0 ? 3 * 60 * MIN : EVERY[s.kind];
      await admin.from("odds_sources").update({
        last_ok: new Date().toISOString(), last_count: n, last_error: null, fails: 0,
        next_at: new Date(Date.now() + wait).toISOString(),
      }).eq("key", s.key);
      report[s.key] = `ok ${n}`;
    } catch (e) {
      const fails = (s.fails ?? 0) + 1;
      const gone = e instanceof HttpError && (e.status === 404 || e.status === 410);
      const wait = gone ? 24 * 60 * MIN : Math.min(6 * 60 * MIN, 15 * MIN * 2 ** (fails - 1));
      await admin.from("odds_sources").update({
        last_error: errorMessage(e).slice(0, 300), fails,
        next_at: new Date(Date.now() + wait).toISOString(),
      }).eq("key", s.key);
      report[s.key] = `erreur ${errorMessage(e)}`;
    }
  };
  for (const s of first) await handle(s);
  await Promise.all(lists.map(handle));

  // Cotes des sélections en cours tenues à jour ; ménage des matchs passés
  const { data: refreshed } = await admin.rpc("refresh_pick_odds");
  if (new Date().getMinutes() % 30 === 0) {
    await admin.from("odds_events").delete().lt("commence_time", new Date(Date.now() - 2 * 24 * 60 * MIN).toISOString());
  }
  return { sources: report, picks_updated: refreshed ?? 0 };
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const secret = req.headers.get("x-cron-secret");
  const { data: expected } = await admin.rpc("server_get_config", { p_key: "cron_secret" });
  if (!secret || !expected || secret !== expected) return json({ error: "Accès refusé" }, 401);
  try {
    return json(await run());
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
