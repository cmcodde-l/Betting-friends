// Prochains matchs de foot et cotes Winamax / Betclic (The Odds API), mis en cache
// pour économiser les crédits. Utilisé pour proposer des sélections dans les collectifs.
//   ?action=leagues                 → championnats disponibles
//   ?league=soccer_france_ligue_one → matchs à venir + cotes 1N2 et plus/moins
//   ?event=<id>                     → cotes « les deux marquent » et « double chance » (à la demande)
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { ensureDay, fixturesForDay, hasFootballKey, rankFixtures } from "../_shared/football.ts";

const BASE = "https://api.the-odds-api.com/v4";
const BOOKS = ["winamax_fr", "betclic_fr"];
const LEAGUES = [
  { key: "soccer_france_ligue_one", label: "Ligue 1" },
  { key: "soccer_epl", label: "Premier League" },
  { key: "soccer_spain_la_liga", label: "Liga" },
  { key: "soccer_italy_serie_a", label: "Serie A" },
  { key: "soccer_germany_bundesliga", label: "Bundesliga" },
  { key: "soccer_uefa_champs_league", label: "Ligue des champions" },
  { key: "soccer_uefa_europa_league", label: "Ligue Europa" },
  { key: "soccer_uefa_europa_conference_league", label: "Conference League" },
  { key: "soccer_france_ligue_two", label: "Ligue 2" },
  { key: "soccer_france_coupe_de_france", label: "Coupe de France" },
];
const ODDS_TTL = Number(Deno.env.get("ODDS_TTL_MINUTES") ?? 180) * 60000; // 2 crédits par rafraîchissement
const FORCE_MIN = 15 * 60000;
const EVENTS_TTL = 60 * 60000; // la liste des matchs est gratuite
const EXTRA_TTL = 6 * 3600000;
const HORIZON_DAYS = 10;

function hasOddsKey() {
  return !!Deno.env.get("THE_ODDS_API_KEY");
}

async function oddsApi(path: string, params: Record<string, string> = {}) {
  const key = Deno.env.get("THE_ODDS_API_KEY");
  if (!key) throw new Error("Clé The Odds API absente (secret THE_ODDS_API_KEY)");
  const url = new URL(BASE + path);
  url.searchParams.set("apiKey", key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url);
  const remaining = res.headers.get("x-requests-remaining");
  if (remaining !== null) await admin.rpc("server_put_config", { p_key: "odds_remaining", p_value: remaining });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error("The Odds API : " + (body?.message ?? res.status));
  return body;
}

async function remainingCredits(): Promise<number | null> {
  const { data } = await admin.rpc("server_get_config", { p_key: "odds_remaining" });
  return data === null || data === undefined ? null : Number(data);
}

// Issue de « double chance » → 1X / X2 / 12
function dcKey(name: string, home: string, away: string): string | null {
  const parts = name.split(/\s*\/\s*|\s+or\s+/i).map((p) => p.trim().toLowerCase());
  const side = (p: string) =>
    p === home.toLowerCase() || p === "home" || p === "1" ? "1" : p === away.toLowerCase() || p === "away" || p === "2" ? "2" : /draw|^x$|nul/.test(p) ? "X" : null;
  const s = parts.map(side).filter(Boolean).sort().join("");
  return s === "1X" ? "1X" : s === "2X" ? "X2" : s === "12" ? "12" : null;
}

function parseBook(b: any, home: string, away: string) {
  const out: any = { last_update: b.last_update ?? null };
  for (const m of b.markets ?? []) {
    if (m.key === "h2h") {
      const o: any = {};
      for (const x of m.outcomes ?? []) {
        if (x.name === home) o.home = x.price;
        else if (x.name === away) o.away = x.price;
        else if (/draw/i.test(x.name)) o.draw = x.price;
      }
      out.h2h = o;
    } else if (m.key === "totals") {
      const lines = new Map<number, any>();
      for (const x of m.outcomes ?? []) {
        const l = lines.get(x.point) ?? { point: x.point };
        if (/over/i.test(x.name)) l.over = x.price;
        else if (/under/i.test(x.name)) l.under = x.price;
        lines.set(x.point, l);
      }
      out.totals = [...lines.values()].sort((a, b) => a.point - b.point);
    } else if (m.key === "btts") {
      const o: any = {};
      for (const x of m.outcomes ?? []) {
        if (/yes|oui/i.test(x.name)) o.yes = x.price;
        else if (/no|non/i.test(x.name)) o.no = x.price;
      }
      out.btts = o;
    } else if (m.key === "double_chance") {
      const o: any = {};
      for (const x of m.outcomes ?? []) {
        const k = dcKey(x.name, home, away);
        if (k) o[k] = x.price;
      }
      out.double_chance = o;
    }
  }
  return out;
}

function booksOf(ev: any) {
  const odds: Record<string, unknown> = {};
  for (const b of ev.bookmakers ?? []) {
    if (BOOKS.includes(b.key)) odds[b.key] = parseBook(b, ev.home_team, ev.away_team);
  }
  return odds;
}

const label = (key: string) => LEAGUES.find((l) => l.key === key)?.label ?? key;
const parisDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });

// Associe chaque match au match API-Football (pour le suivi en direct et le règlement automatique)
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
  const { data: state } = await admin.from("odds_leagues").select("*").eq("sport_key", key).maybeSingle();
  const now = Date.now();
  const age = (t?: string | null) => (t ? now - new Date(t).getTime() : Infinity);

  if (age(state?.events_at) > EVENTS_TTL) {
    const events = (await oddsApi(`/sports/${key}/events`, { dateFormat: "iso" })) as any[];
    if (events.length) {
      const { error } = await admin.from("odds_events").upsert(
        events.map((e) => ({
          id: e.id, sport_key: key, league: label(key), commence_time: e.commence_time,
          home_team: e.home_team, away_team: e.away_team, updated_at: new Date().toISOString(),
        })),
      );
      if (error) throw new Error(error.message);
    }
    await admin.from("odds_leagues").upsert({ sport_key: key, events_at: new Date().toISOString(), odds_at: state?.odds_at ?? null });
  }

  const horizon = new Date(now + HORIZON_DAYS * 86400000).toISOString();
  const { count } = await admin
    .from("odds_events")
    .select("id", { count: "exact", head: true })
    .eq("sport_key", key)
    .gt("commence_time", new Date().toISOString())
    .lt("commence_time", horizon);

  const oddsAge = age(state?.odds_at);
  if ((count ?? 0) > 0 && (oddsAge > ODDS_TTL || (force && oddsAge > FORCE_MIN))) {
    const list = (await oddsApi(`/sports/${key}/odds`, {
      bookmakers: BOOKS.join(","),
      markets: "h2h,totals",
      oddsFormat: "decimal",
      dateFormat: "iso",
    })) as any[];
    const stamp = new Date().toISOString();
    if (list.length) {
      const { error } = await admin.from("odds_events").upsert(
        list.map((e) => ({
          id: e.id, sport_key: key, league: label(key), commence_time: e.commence_time,
          home_team: e.home_team, away_team: e.away_team, odds: booksOf(e), odds_updated_at: stamp, updated_at: stamp,
        })),
      );
      if (error) throw new Error(error.message);
    }
    await admin.from("odds_leagues").upsert({ sport_key: key, events_at: stamp, odds_at: stamp });
  }

  const { data: events, error } = await admin
    .from("odds_events")
    .select("*")
    .eq("sport_key", key)
    .gt("commence_time", new Date().toISOString())
    .lt("commence_time", horizon)
    .order("commence_time")
    .limit(80);
  if (error) throw new Error(error.message);
  await linkFixtures(events ?? []);
  return events ?? [];
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);
  if (!hasOddsKey()) return json({ odds_data: false, leagues: LEAGUES, events: [] });

  try {
    const url = new URL(req.url);

    if (url.searchParams.get("action") === "leagues") {
      let leagues = LEAGUES;
      try {
        const sports = (await oddsApi("/sports")) as any[]; // gratuit
        const active = new Set(sports.filter((s) => s.active).map((s) => s.key));
        leagues = LEAGUES.filter((l) => active.has(l.key));
      } catch (e) {
        console.error("sports", errorMessage(e));
      }
      return json({ odds_data: true, leagues, remaining: await remainingCredits() });
    }

    const eventId = url.searchParams.get("event");
    if (eventId) {
      const { data: ev } = await admin.from("odds_events").select("*").eq("id", eventId).maybeSingle();
      if (!ev) return json({ error: "Match introuvable" }, 404);
      const fresh = ev.extra_updated_at && Date.now() - new Date(ev.extra_updated_at).getTime() < EXTRA_TTL;
      if (!fresh && new Date(ev.commence_time).getTime() > Date.now()) {
        const data = await oddsApi(`/sports/${ev.sport_key}/events/${eventId}/odds`, {
          bookmakers: BOOKS.join(","),
          markets: "btts,double_chance",
          oddsFormat: "decimal",
          dateFormat: "iso",
        });
        ev.extra_odds = booksOf(data);
        ev.extra_updated_at = new Date().toISOString();
        await admin.from("odds_events").update({ extra_odds: ev.extra_odds, extra_updated_at: ev.extra_updated_at }).eq("id", eventId);
      }
      return json({ odds_data: true, event: ev, remaining: await remainingCredits() });
    }

    const league = url.searchParams.get("league") ?? LEAGUES[0].key;
    if (!LEAGUES.some((l) => l.key === league)) return json({ error: "Championnat inconnu" }, 400);
    const events = await loadLeague(league, url.searchParams.get("refresh") === "1");
    return json({ odds_data: true, league, events, remaining: await remainingCredits() });
  } catch (e) {
    return json({ error: errorMessage(e), odds_data: true }, 500);
  }
});
