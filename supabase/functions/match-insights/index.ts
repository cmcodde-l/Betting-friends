// Fiche de match : forme, absents, calendrier, compos, confrontations, et
// suggestions de paris expliquées (avec la « cote juste » quand on a une probabilité).
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { af, hasFootballKey, mapFixture, upsertFixtures } from "../_shared/football.ts";
import { callClaude, hasClaudeKey, textOf } from "../_shared/claude.ts";

const CACHE_MS = 6 * 3600 * 1000;

const pct = (s: unknown): number | null => {
  const n = parseFloat(String(s ?? "").replace("%", ""));
  return Number.isFinite(n) ? n / 100 : null;
};
const num = (s: unknown): number | null => {
  const n = parseFloat(String(s ?? ""));
  return Number.isFinite(n) ? n : null;
};
const fair = (p: number | null) => (p && p > 0 ? Math.round((1 / p) * 100) / 100 : null);
const daysBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 86400000;

function translateAdvice(advice: string | null): string | null {
  if (!advice) return null;
  return advice
    .replace(/^Combo /i, "Combiné ")
    .replace(/Double chance\s*:\s*(.+?) or draw/i, "Double chance : $1 ou nul")
    .replace(/Winner\s*:\s*/i, "Vainqueur : ")
    .replace(/\band target\b/i, "et")
    .replace(/\bUnder\b/gi, "moins de")
    .replace(/\bOver\b/gi, "plus de")
    .replace(/\bdraw\b/gi, "nul")
    .replace(/No predictions available/i, "Pas de pronostic disponible");
}

async function nextMatch(teamId: number, afterIso: string, fixtureId: number) {
  const list = await af("/fixtures", { team: teamId, next: 4, timezone: "Europe/Paris" });
  const next = list
    .filter((r) => r.fixture.id !== fixtureId && r.fixture.date > afterIso)
    .sort((a, b) => a.fixture.date.localeCompare(b.fixture.date))[0];
  if (!next) return null;
  const isHome = next.teams.home.id === teamId;
  return {
    date: next.fixture.date,
    competition: next.league?.name ?? null,
    league_id: next.league?.id ?? null,
    opponent: isHome ? next.teams.away.name : next.teams.home.name,
    home: isHome,
    days_after: Math.round(daysBetween(afterIso, next.fixture.date) * 10) / 10,
  };
}

function teamBlock(t: any) {
  const last5 = t?.last_5 ?? {};
  const leagueForm: string = t?.league?.form ?? "";
  return {
    id: t?.id ?? null,
    name: t?.name ?? "?",
    logo: t?.logo ?? null,
    form: leagueForm.slice(-5),
    last5_form_pct: pct(last5.form),
    goals_for_avg: num(last5?.goals?.for?.average),
    goals_against_avg: num(last5?.goals?.against?.average),
  };
}

function buildSuggestions(d: any) {
  const out: any[] = [];
  const { home, away, percent, injuries, schedule } = d;
  const pH = percent.home, pD = percent.draw, pA = percent.away;
  const injH = injuries.filter((i: any) => i.team_id === home.id && i.type === "Missing Fixture").length;
  const injA = injuries.filter((i: any) => i.team_id === away.id && i.type === "Missing Fixture").length;
  const wins = (f: string) => (f.match(/W/g) ?? []).length;
  const rotation = (s: any) => s && s.days_after <= 4;

  if (pH !== null && pA !== null && pD !== null) {
    const favHome = pH >= pA;
    const fav = favHome ? home : away;
    const pFav = favHome ? pH : pA;
    const favInj = favHome ? injH : injA;
    const oppInj = favHome ? injA : injH;
    const favSched = favHome ? schedule.home : schedule.away;
    const reasons: string[] = [];
    const cautions: string[] = [];
    if (fav.form) reasons.push(`${fav.name} : ${wins(fav.form)} victoire(s) sur les 5 derniers matchs (${fav.form})`);
    if (oppInj >= 2) reasons.push(`${oppInj} absents côté ${favHome ? away.name : home.name}`);
    if (favInj >= 2) cautions.push(`${favInj} absents côté ${fav.name}`);
    if (rotation(favSched)) cautions.push(`${fav.name} rejoue ${favSched.days_after <= 3 ? "dans 3 jours" : "4 jours après"} (${favSched.competition}) : rotation possible`);

    if (pFav >= 0.5 && cautions.length === 0) {
      out.push({
        title: `${fav.name} gagne`,
        market: "1x2",
        pick: favHome ? "1" : "2",
        probability: pFav,
        fair_odds: fair(pFav),
        reasons,
        cautions,
      });
    } else if (pFav >= 0.4) {
      const p = pFav + pD;
      out.push({
        title: `${fav.name} ou nul (double chance)`,
        market: "double_chance",
        pick: favHome ? "1X" : "X2",
        probability: Math.min(p, 0.99),
        fair_odds: fair(p),
        reasons,
        cautions: cautions.length ? cautions : ["Favori moins net : la double chance limite le risque"],
      });
    }
    if (pD >= 0.3 && Math.abs(pH - pA) <= 0.15) {
      out.push({
        title: "Match nul",
        market: "1x2",
        pick: "X",
        probability: pD,
        fair_odds: fair(pD),
        reasons: ["Équipes très proches selon le modèle", `Nul estimé à ${Math.round(pD * 100)} %`],
        cautions: ["Pari risqué : à réserver aux grosses cotes"],
      });
    }
  }

  const gH = (home.goals_for_avg ?? 0) + (away.goals_against_avg ?? 0);
  const gA = (away.goals_for_avg ?? 0) + (home.goals_against_avg ?? 0);
  const expected = (gH + gA) / 2;
  if (home.goals_for_avg !== null && away.goals_for_avg !== null) {
    if (expected >= 2.9) {
      out.push({
        title: "Plus de 2,5 buts",
        market: "over_under",
        pick: "over",
        line: 2.5,
        probability: null,
        fair_odds: null,
        reasons: [`Environ ${expected.toFixed(1)} buts par match en moyenne sur la forme récente des deux équipes`],
        cautions: [],
      });
    } else if (expected <= 2.1) {
      out.push({
        title: "Moins de 2,5 buts",
        market: "over_under",
        pick: "under",
        line: 2.5,
        probability: null,
        fair_odds: null,
        reasons: [`Seulement ${expected.toFixed(1)} buts par match en moyenne sur la forme récente`],
        cautions: [],
      });
    }
    if ((home.goals_for_avg ?? 0) >= 1.3 && (away.goals_for_avg ?? 0) >= 1.3 &&
        (home.goals_against_avg ?? 0) >= 1 && (away.goals_against_avg ?? 0) >= 1) {
      out.push({
        title: "Les deux équipes marquent",
        market: "btts",
        pick: "yes",
        probability: null,
        fair_odds: null,
        reasons: ["Les deux attaques marquent régulièrement et les deux défenses encaissent"],
        cautions: [],
      });
    }
  }
  return out;
}

async function analystNote(d: any): Promise<string | null> {
  if (!hasClaudeKey()) return null;
  try {
    const compact = {
      match: `${d.home.name} - ${d.away.name}`,
      competition: d.league,
      probabilites: d.percent,
      forme: { [d.home.name]: d.home.form, [d.away.name]: d.away.form },
      buts_moyens: { home: [d.home.goals_for_avg, d.home.goals_against_avg], away: [d.away.goals_for_avg, d.away.goals_against_avg] },
      absents: d.injuries.map((i: any) => `${i.player} (${i.team}, ${i.reason ?? i.type})`).slice(0, 12),
      calendrier: d.schedule,
      confrontations: d.h2h.slice(0, 5).map((h: any) => `${h.home} ${h.score} ${h.away}`),
      conseil_modele: d.advice,
    };
    const res = await callClaude({
      max_tokens: 400,
      messages: [{
        role: "user",
        content:
          `Voici des données sur un match de foot (JSON) :\n${JSON.stringify(compact)}\n\n` +
          "Écris en français, sur un ton de pote qui s'y connaît, 3 à 4 phrases d'analyse : le rapport de forces, " +
          "l'impact des absents et du calendrier, et l'angle de pari qui te semble le plus cohérent. " +
          "Reste prudent : jamais de certitude, pas d'incitation à miser plus. Pas de titre, pas de liste.",
      }],
    });
    return textOf(res) || null;
  } catch (e) {
    console.error("analyse", errorMessage(e));
    return null;
  }
}

async function loadFixture(id: number) {
  const { data } = await admin.from("fixtures").select("*").eq("id", id).maybeSingle();
  if (data) return data;
  const list = await af("/fixtures", { id, timezone: "Europe/Paris" });
  if (!list[0]) return null;
  await upsertFixtures([mapFixture(list[0])]);
  const { data: again } = await admin.from("fixtures").select("*").eq("id", id).maybeSingle();
  return again;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);
  if (!hasFootballKey()) return json({ error: "Données foot non activées (clé API-Football manquante)", football_data: false }, 503);

  try {
    const url = new URL(req.url);
    const id = Number(url.searchParams.get("fixture"));
    const force = url.searchParams.get("refresh") === "1";
    if (!Number.isFinite(id) || id <= 0) return json({ error: "Match inconnu" }, 400);

    const fx = await loadFixture(id);
    if (!fx) return json({ error: "Match introuvable" }, 404);
    const minutesToKickoff = (new Date(fx.kickoff).getTime() - Date.now()) / 60000;

    const { data: cached } = await admin.from("match_insights").select("*").eq("fixture_id", id).maybeSingle();
    const fresh = cached && Date.now() - new Date(cached.fetched_at).getTime() < CACHE_MS;
    const lastCheck = cached?.data?.lineups_checked_at ? new Date(cached.data.lineups_checked_at).getTime() : 0;
    const needLineups = minutesToKickoff < 75 && minutesToKickoff > -130 &&
      !(cached?.data?.lineups?.length > 0) && Date.now() - lastCheck > 10 * 60000;

    if (cached && fresh && !force && !needLineups) return json({ fixture: fx, insights: cached.data });

    let d: any;
    if (cached && fresh && !force && needLineups) {
      d = cached.data;
    } else {
      const [pred] = await af("/predictions", { fixture: id });
      const injuriesRaw = await af("/injuries", { fixture: id }).catch(() => []);
      const p = pred?.predictions ?? {};
      d = {
        league: pred?.league?.name ?? fx.league_name,
        home: teamBlock(pred?.teams?.home ?? { id: fx.home_id, name: fx.home_name, logo: fx.home_logo }),
        away: teamBlock(pred?.teams?.away ?? { id: fx.away_id, name: fx.away_name, logo: fx.away_logo }),
        percent: { home: pct(p?.percent?.home), draw: pct(p?.percent?.draw), away: pct(p?.percent?.away) },
        advice: translateAdvice(p?.advice ?? null),
        comparison: pred?.comparison ?? null,
        h2h: (pred?.h2h ?? [])
          .sort((a: any, b: any) => b.fixture.date.localeCompare(a.fixture.date))
          .slice(0, 6)
          .map((h: any) => ({
            date: h.fixture.date,
            home: h.teams.home.name,
            away: h.teams.away.name,
            score: `${h.goals.home ?? "-"}-${h.goals.away ?? "-"}`,
          })),
        injuries: injuriesRaw.map((i: any) => ({
          player: i.player?.name,
          team: i.team?.name,
          team_id: i.team?.id,
          type: i.player?.type,
          reason: i.player?.reason,
        })),
        schedule: { home: null, away: null },
        lineups: [],
      };
      const [nh, na] = await Promise.all([
        fx.home_id ? nextMatch(fx.home_id, fx.kickoff, id).catch(() => null) : null,
        fx.away_id ? nextMatch(fx.away_id, fx.kickoff, id).catch(() => null) : null,
      ]);
      d.schedule = { home: nh, away: na };
      d.suggestions = buildSuggestions(d);
      d.analyst = await analystNote(d);
    }

    if (needLineups) {
      const lu = await af("/fixtures/lineups", { fixture: id }).catch(() => []);
      d.lineups = lu.map((l: any) => ({
        team: l.team?.name,
        team_id: l.team?.id,
        formation: l.formation,
        coach: l.coach?.name ?? null,
        start: (l.startXI ?? []).map((p: any) => ({ name: p.player?.name, number: p.player?.number, pos: p.player?.pos })),
      }));
      d.lineups_checked_at = new Date().toISOString();
    }

    await admin.from("match_insights").upsert({ fixture_id: id, data: d, fetched_at: new Date().toISOString() });
    return json({ fixture: fx, insights: d });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
