// Source gratuite des stats, du face-à-face et des absents : API-Football (clé API_FOOTBALL_KEY).
// Quota gratuit ≈ 100 requêtes par jour : tout est mis en cache, et on s'arrête avant d'avoir tout consommé.
import { admin } from "./http.ts";
import {
  type Absence, type FixtureRef, type MatchContext, findFixture, parseH2H, parseInjuries, parseTeamStats, playerRole, slimFixtures,
} from "./context.ts";

const BASE = "https://v3.football.api-sports.io";
const DAILY_BUDGET = 90; // on garde une marge sous les 100 requêtes
const MAX_PLAYERS_PER_TEAM = 4;

export const hasApiFootball = () => !!Deno.env.get("API_FOOTBALL_KEY");

async function cacheGet<T>(key: string, ttlMs: number): Promise<T | null> {
  const { data } = await admin.from("api_cache").select("data, created_at").eq("key", key).maybeSingle();
  return data && Date.now() - Date.parse(data.created_at) < ttlMs ? (data.data as T) : null;
}
async function cacheSet(key: string, value: unknown) {
  await admin.from("api_cache").upsert({ key, data: value, created_at: new Date().toISOString() });
}

class Quota extends Error {}

async function spend(): Promise<void> {
  const key = `budget:${new Date().toISOString().slice(0, 10)}`;
  const { data } = await admin.from("api_cache").select("data").eq("key", key).maybeSingle();
  const n = (data?.data?.n as number | undefined) ?? 0;
  if (n >= DAILY_BUDGET) throw new Quota("quota du jour atteint");
  await admin.from("api_cache").upsert({ key, data: { n: n + 1 }, created_at: new Date().toISOString() });
}

async function af(path: string, params: Record<string, string | number>): Promise<any[]> {
  await spend();
  const url = `${BASE}${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`;
  const res = await fetch(url, { headers: { "x-apisports-key": Deno.env.get("API_FOOTBALL_KEY")! } });
  const body = await res.json().catch(() => ({}));
  const errs = body?.errors;
  const msg = errs && !Array.isArray(errs) ? Object.values(errs).join(" ; ") : Array.isArray(errs) && errs.length ? errs.join(" ; ") : "";
  if (!res.ok || msg) throw new Error(msg || `HTTP ${res.status}`);
  return body?.response ?? [];
}
// teams/statistics renvoie un objet et non une liste
async function afObject(path: string, params: Record<string, string | number>): Promise<any> {
  await spend();
  const url = `${BASE}${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`;
  const res = await fetch(url, { headers: { "x-apisports-key": Deno.env.get("API_FOOTBALL_KEY")! } });
  const body = await res.json().catch(() => ({}));
  const errs = body?.errors;
  const msg = errs && !Array.isArray(errs) ? Object.values(errs).join(" ; ") : "";
  if (!res.ok || msg) throw new Error(msg || `HTTP ${res.status}`);
  return body;
}

const settle = async <T>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch (e) { if (e instanceof Quota) throw e; console.log("api-football :", (e as Error).message); return null; } };

export async function loadContext(m: { eventId: string; home: string; away: string; kickoff: string }): Promise<{ ctx: MatchContext | null; why?: string }> {
  if (!hasApiFootball()) return { ctx: null, why: "source non configurée" };
  const cached = await cacheGet<MatchContext>(`ctx:${m.eventId}`, 5 * 3600000);
  if (cached) return { ctx: cached };
  try {
    // 1. Le match dans la source (liste du jour, partagée par tous les matchs de la journée)
    const day = new Date(m.kickoff).toISOString().slice(0, 10);
    let list = await cacheGet<FixtureRef[]>(`fx:${day}`, 6 * 3600000);
    if (!list) {
      list = slimFixtures(await af("/fixtures", { date: day }));
      if (list.length) await cacheSet(`fx:${day}`, list);
    }
    const fx = findFixture(list, m.home, m.away, m.kickoff);
    if (!fx) return { ctx: null, why: "match introuvable dans la source" };
    const { season, id: league } = fx.league;

    // 2. Stats des deux équipes, face-à-face, absents
    const [sh, sa, h2h, inj] = await Promise.all([
      settle(afObject("/teams/statistics", { league, season, team: fx.h.id })),
      settle(afObject("/teams/statistics", { league, season, team: fx.a.id })),
      settle(af("/fixtures/headtohead", { h2h: `${fx.h.id}-${fx.a.id}`, last: 6 })),
      settle(af("/injuries", { fixture: fx.id })),
    ]);
    const home = sh ? parseTeamStats(sh, "home") : null;
    const away = sa ? parseTeamStats(sa, "away") : null;

    // 3. Poids habituel de chaque absent (quelques joueurs par équipe pour ménager le quota)
    let absences: MatchContext["absences"] = null;
    if (inj) {
      const raw = parseInjuries(inj);
      const build = async (teamId: number, played: number | null): Promise<Absence[]> => {
        const mine = raw.filter((r) => r.teamId === teamId);
        const out: Absence[] = [];
        for (const [i, r] of mine.entries()) {
          let info = { position: null as string | null, starts: null as number | null, apps: null as number | null, role: null as Absence["role"] };
          if (i < MAX_PLAYERS_PER_TEAM) {
            const key = `pl:${r.id}:${season}`;
            let resp = await cacheGet<any[]>(key, 24 * 3600000);
            if (!resp) { resp = await settle(af("/players", { id: r.id, season })); if (resp) await cacheSet(key, resp); }
            if (resp) info = playerRole(resp, teamId, league, played);
          }
          out.push({ name: r.name, status: r.status, reason: r.reason, ...info });
        }
        // titulaires d'abord
        const rank = (a: Absence) => (a.role === "titulaire" ? 0 : a.role === "rotation" ? 1 : a.role === "peu utilisé" ? 3 : 2);
        return out.sort((a, b) => rank(a) - rank(b));
      };
      absences = { home: await build(fx.h.id, home?.played ?? null), away: await build(fx.a.id, away?.played ?? null) };
    }
    const ctx: MatchContext = { fixture_id: fx.id, source: "api-football", at: new Date().toISOString(), home, away, h2h: h2h ? parseH2H(h2h, fx.h.id) : null, absences };
    await cacheSet(`ctx:${m.eventId}`, ctx);
    return { ctx };
  } catch (e) {
    return { ctx: null, why: e instanceof Quota ? "quota du jour atteint" : (e as Error).message.slice(0, 80) };
  }
}
