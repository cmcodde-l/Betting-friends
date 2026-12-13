// Liste des matchs d'une journée (pour choisir un match à la main ou parcourir les analyses).
import { errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { ensureDay, fixturesForDay, hasFootballKey, normalizeTeam, POPULAR_LEAGUES, todayParis } from "../_shared/football.ts";

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);
  if (!hasFootballKey()) return json({ fixtures: [], football_data: false });

  try {
    const url = new URL(req.url);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("date") ?? "") ? url.searchParams.get("date")! : todayParis();
    const q = normalizeTeam(url.searchParams.get("q") ?? "");
    const all = url.searchParams.get("all") === "1";

    await ensureDay(day);
    let list = await fixturesForDay(day);
    if (q) {
      list = list.filter((f) => normalizeTeam(f.home_name).includes(q) || normalizeTeam(f.away_name).includes(q));
    } else if (!all) {
      list = list.filter((f) => POPULAR_LEAGUES.includes(f.league_id));
    }
    list.sort((a, b) => {
      const pa = POPULAR_LEAGUES.indexOf(a.league_id);
      const pb = POPULAR_LEAGUES.indexOf(b.league_id);
      return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb) || a.kickoff.localeCompare(b.kickoff);
    });
    return json({ fixtures: list.slice(0, 300).map(({ events: _e, ...f }) => f), football_data: true, day });
  } catch (e) {
    return json({ error: errorMessage(e), football_data: true }, 500);
  }
});
