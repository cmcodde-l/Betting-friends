// Prochains matchs de foot et cotes Winamax / Betclic, lues sur leurs pages publiques
// (sans service payant). Mises en cache pour limiter les visites sur leurs sites.
//   ?action=leagues  → championnats disponibles
//   ?league=fr_ligue1 → matchs à venir + cote 1N2 des deux bookmakers
//   ?event=<id>      → page du match : plus/moins, les deux marquent, double chance
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { ensureDay, fixturesForDay, hasFootballKey, normalizeTeam, rankFixtures } from "../_shared/football.ts";
import {
  betclicListing, betclicMatchMarkets, extractBetclicState, extractWinamaxState, LEAGUES,
  type ScrapedMatch, winamaxListing, winamaxMatchMarkets,
} from "../_shared/bookies.ts";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const LIST_TTL = 20 * 60000; // listes de matchs : au plus une visite toutes les 20 min
const FORCE_MIN = 5 * 60000;
const MATCH_TTL = 30 * 60000; // page d'un match : au plus toutes les 30 min
const HORIZON_DAYS = 30; // la trêve hivernale peut laisser 3 semaines sans match

async function getHtml(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9", Accept: "text/html,application/xhtml+xml" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function lastRun(key: string): Promise<number> {
  const { data } = await admin.from("odds_leagues").select("odds_at").eq("sport_key", key).maybeSingle();
  return data?.odds_at ? new Date(data.odds_at).getTime() : 0;
}
async function markRun(key: string) {
  await admin.from("odds_leagues").upsert({ sport_key: key, odds_at: new Date().toISOString() });
}

const sameTeams = (a: { home_team: string; away_team: string }, m: ScrapedMatch) => {
  const close = (x: string, y: string) => {
    const nx = normalizeTeam(x), ny = normalizeTeam(y);
    return !!nx && !!ny && (nx === ny || nx.includes(ny) || ny.includes(nx));
  };
  return close(a.home_team, m.home) && close(a.away_team, m.away);
};

// Fusionne les matchs d'un bookmaker dans le cache (un match = une ligne, les deux bookmakers dedans)
async function saveMatches(leagueKey: string, label: string, matches: ScrapedMatch[], betclicComp?: number) {
  if (matches.length === 0) return;
  const { data: existing } = await admin
    .from("odds_events")
    .select("id, odds, home_team, away_team, commence_time, winamax_id, betclic_id")
    .eq("sport_key", leagueKey)
    .gt("commence_time", new Date(Date.now() - 3 * 3600000).toISOString());
  const rows = (existing ?? []) as any[];
  const now = new Date().toISOString();
  const out = new Map<string, any>();
  for (const m of matches) {
    const kick = new Date(m.kickoff).getTime();
    let row = rows.find((r) =>
      (m.sr && r.id === `sr:${m.sr}`) ||
      (m.book === "winamax_fr" && r.winamax_id === m.bookId) ||
      (m.book === "betclic_fr" && r.betclic_id === m.bookId)
    ) ?? rows.find((r) => Math.abs(new Date(r.commence_time).getTime() - kick) < 3 * 3600000 && sameTeams(r, m));
    const id = row?.id ?? (m.sr ? `sr:${m.sr}` : `${m.book === "winamax_fr" ? "wm" : "bc"}:${m.bookId}`);
    const odds = { ...(row?.odds ?? {}), [m.book]: { ...(row?.odds?.[m.book] ?? {}), ...m.odds } };
    const rec: any = {
      id,
      sport_key: leagueKey,
      league: label,
      commence_time: m.book === "winamax_fr" || !row ? m.kickoff : row.commence_time,
      home_team: row?.home_team ?? m.home,
      away_team: row?.away_team ?? m.away,
      odds,
      odds_updated_at: now,
      updated_at: now,
      winamax_id: m.book === "winamax_fr" ? m.bookId : row?.winamax_id ?? null,
      betclic_id: m.book === "betclic_fr" ? m.bookId : row?.betclic_id ?? null,
    };
    if (m.book === "betclic_fr" && betclicComp) rec.betclic_comp = String(betclicComp);
    out.set(id, rec);
    if (row) Object.assign(row, rec);
    else rows.push(rec);
  }
  const { error } = await admin.from("odds_events").upsert([...out.values()]);
  if (error) throw new Error(error.message);
}

async function refreshWinamax() {
  const html = await getHtml("https://www.winamax.fr/paris-sportifs/sports/1");
  const state = extractWinamaxState(html);
  if (!state) throw new Error("Winamax : page illisible");
  const all = winamaxListing(state, LEAGUES.map((l) => l.winamax));
  for (const l of LEAGUES) await saveMatches(l.key, l.label, all.filter((m) => m.tournamentId === l.winamax));
}

async function refreshBetclic(league: (typeof LEAGUES)[number]) {
  const html = await getHtml(`https://www.betclic.fr/football-s1/x-c${league.betclic}`);
  const state = extractBetclicState(html);
  if (!state) throw new Error("Betclic : page illisible");
  await saveMatches(league.key, league.label, betclicListing(state), league.betclic);
}

// Associe chaque match au match API-Football (si la clé existe) pour le suivi en direct
const parisDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
async function linkFixtures(events: any[]) {
  if (!hasFootballKey()) return;
  const todo = events.filter((e) => !e.fixture_id && new Date(e.commence_time).getTime() < Date.now() + 7 * 86400000);
  const byDay = new Map<string, any[]>();
  for (const e of todo) byDay.set(parisDay(e.commence_time), [...(byDay.get(parisDay(e.commence_time)) ?? []), e]);
  for (const [day, list] of byDay) {
    try {
      await ensureDay(day);
      const fixtures = await fixturesForDay(day);
      for (const e of list) {
        const best = rankFixtures(e.home_team, e.away_team, fixtures)[0];
        if (best && best.score >= 0.6) {
          e.fixture_id = best.fixture.id;
          await admin.from("odds_events").update({ fixture_id: best.fixture.id }).eq("id", e.id);
        }
      }
    } catch (err) {
      console.error("rapprochement", errorMessage(err));
    }
  }
}

async function loadLeague(key: string, force: boolean) {
  const league = LEAGUES.find((l) => l.key === key)!;
  const errors: string[] = [];
  const stale = async (k: string) => {
    const age = Date.now() - (await lastRun(k));
    return age > LIST_TTL || (force && age > FORCE_MIN);
  };
  // Winamax d'abord (ses noms d'équipes servent de référence), puis Betclic
  if (await stale("winamax:all")) {
    try {
      await refreshWinamax();
      await markRun("winamax:all");
    } catch (e) {
      errors.push("Winamax indisponible");
      console.error("winamax", errorMessage(e));
    }
  }
  if (await stale(`betclic:${league.betclic}`)) {
    try {
      await refreshBetclic(league);
      await markRun(`betclic:${league.betclic}`);
    } catch (e) {
      errors.push("Betclic indisponible");
      console.error("betclic", errorMessage(e));
    }
  }
  const { data: events, error } = await admin
    .from("odds_events")
    .select("*")
    .eq("sport_key", key)
    .gt("commence_time", new Date().toISOString())
    .lt("commence_time", new Date(Date.now() + HORIZON_DAYS * 86400000).toISOString())
    .order("commence_time")
    .limit(80);
  if (error) throw new Error(error.message);
  await linkFixtures(events ?? []);
  return { events: events ?? [], errors };
}

async function loadEvent(id: string) {
  const { data: ev } = await admin.from("odds_events").select("*").eq("id", id).maybeSingle();
  if (!ev) return null;
  const fresh = ev.extra_updated_at && Date.now() - new Date(ev.extra_updated_at).getTime() < MATCH_TTL;
  if (fresh || new Date(ev.commence_time).getTime() < Date.now()) return ev;

  const [w, b] = await Promise.allSettled([
    ev.winamax_id
      ? getHtml(`https://www.winamax.fr/paris-sportifs/match/${ev.winamax_id}`).then((h) => winamaxMatchMarkets(extractWinamaxState(h), ev.winamax_id))
      : Promise.resolve(null),
    ev.betclic_id && ev.betclic_comp
      ? getHtml(`https://www.betclic.fr/football-s1/x-c${ev.betclic_comp}/x-m${ev.betclic_id}`).then((h) => betclicMatchMarkets(extractBetclicState(h)))
      : Promise.resolve(null),
  ]);
  const extra: any = { ...(ev.extra_odds ?? {}) };
  const odds: any = { ...(ev.odds ?? {}) };
  for (const [book, r] of [["winamax_fr", w], ["betclic_fr", b]] as const) {
    if (r.status === "fulfilled" && r.value && Object.keys(r.value).length) {
      extra[book] = r.value;
      if (r.value.h2h) odds[book] = { ...(odds[book] ?? {}), h2h: r.value.h2h };
    } else if (r.status === "rejected") console.error(book, errorMessage(r.reason));
  }
  const stamp = new Date().toISOString();
  await admin.from("odds_events").update({ extra_odds: extra, extra_updated_at: stamp, odds, odds_updated_at: stamp }).eq("id", id);
  return { ...ev, extra_odds: extra, extra_updated_at: stamp, odds, odds_updated_at: stamp };
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const secret = req.headers.get("x-cron-secret");
  let allowed = !!(await requireUser(req));
  if (!allowed && secret) {
    const { data: expected } = await admin.rpc("server_get_config", { p_key: "cron_secret" });
    allowed = !!expected && secret === expected;
  }
  if (!allowed) return json({ error: "Non connecté" }, 401);

  try {
    const url = new URL(req.url);
    if (url.searchParams.get("action") === "leagues") {
      return json({ odds_data: true, leagues: LEAGUES.map(({ key, label }) => ({ key, label })) });
    }
    const eventId = url.searchParams.get("event");
    if (eventId) {
      const event = await loadEvent(eventId);
      return event ? json({ odds_data: true, event }) : json({ error: "Match introuvable" }, 404);
    }
    const key = url.searchParams.get("league") ?? LEAGUES[0].key;
    if (!LEAGUES.some((l) => l.key === key)) return json({ error: "Championnat inconnu" }, 400);
    const { events, errors } = await loadLeague(key, url.searchParams.get("refresh") === "1");
    return json({ odds_data: true, league: key, events, errors });
  } catch (e) {
    return json({ error: errorMessage(e), odds_data: true }, 500);
  }
});
