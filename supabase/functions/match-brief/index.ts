// Fiche d'un match rédigée par une IA (Gemini ou Claude) : les deux équipes, le match et une recommandation
// (1, N ou 2), sans utiliser les cotes. Appuyée sur ses connaissances des clubs et sur les
// données à jour du catalogue : forme, classement, derniers résultats, calendrier.
// Mise en cache par match (partagée par tous les groupes).
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { callClaude, claudeModel, hasClaudeKey, toolInput } from "../_shared/claude.ts";
import { callGeminiJson, callGeminiSearch, hasGeminiKey } from "../_shared/gemini.ts";
import { contextFacts, parseGeminiContext, type MatchContext } from "../_shared/context.ts";
import { BRIEF_SCHEMA, BRIEF_SYSTEM, parseBrief, type Brief } from "../_shared/brief.ts";

const FRESH = 6 * 3600000; // une fiche sert 6 h avant le match (les absents changent) ; après le coup d'envoi, elle est figée

const TOOL = {
  name: "fiche_match",
  description: "Fiche courte d'un match de foot pour un groupe d'amis qui fait un ticket 1N2.",
  input_schema: BRIEF_SCHEMA,
};

// Gemini d'abord (clé GEMINI_API_KEY), sinon Claude (clé ANTHROPIC_API_KEY)
async function writeBrief(facts: string): Promise<{ brief: Brief | null; model: string }> {
  const user = `Rédige la fiche de ce match.\n\n${facts}`;
  if (hasGeminiKey()) {
    const r = await callGeminiJson({ system: BRIEF_SYSTEM, user, schema: BRIEF_SCHEMA });
    return { brief: parseBrief(r.text), model: r.model };
  }
  const model = Deno.env.get("CLAUDE_BRIEF_MODEL") ?? claudeModel();
  const data = await callClaude({
    model, max_tokens: 1200, system: BRIEF_SYSTEM, tools: [TOOL],
    tool_choice: { type: "tool", name: TOOL.name },
    messages: [{ role: "user", content: user }],
  });
  const b = toolInput(data, TOOL.name);
  return { brief: b ? parseBrief(JSON.stringify(b)) : null, model: data?.model ?? model };
}

const formFr = (f?: string | null) => (f ? [...f].map((c) => (c === "W" ? "V" : c === "D" ? "N" : "D")).join(" ") : "inconnue");
const day = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);

  try {
    const body = await req.json();
    const eventId = String(body?.event_id ?? "");
    if (!eventId) return json({ error: "Match manquant" }, 400);

    const { data: cached } = await admin.from("match_briefs").select("data, created_at").eq("event_id", eventId).maybeSingle();
    if (body?.cache_only) return json(cached ? { brief: cached.data, generated_at: cached.created_at } : { brief: null, reason: "none" });
    const { data: ev } = await admin
      .from("odds_events")
      .select("id, league, country, commence_time, home_team, away_team, home_form, away_form, home_rank, away_rank")
      .eq("id", eventId)
      .maybeSingle();
    if (!ev) {
      // Un match hors catalogue (déjà joué ou retiré) : seulement s'il est dans un ticket
      const { count } = await admin.from("shared_picks").select("id", { count: "exact", head: true }).eq("event_id", eventId);
      if (!count) return json({ error: "Match introuvable" }, 404);
    }
    const m = ev ?? {
      id: eventId, league: body.league ?? null, country: body.country ?? null, commence_time: body.kickoff,
      home_team: body.home, away_team: body.away, home_form: null, away_form: null, home_rank: null, away_rank: null,
    };
    if (!m.home_team || !m.away_team || !m.commence_time) return json({ error: "Match introuvable" }, 404);
    const kickoff = Date.parse(m.commence_time);
    if (cached && (Date.now() - Date.parse(cached.created_at) < FRESH || Date.now() > kickoff)) {
      return json({ brief: cached.data, generated_at: cached.created_at });
    }
    if (!hasGeminiKey() && !hasClaudeKey()) return json({ brief: null, reason: "no_key" });

    // Données récentes : derniers résultats connus et calendrier des deux équipes
    const teams = [m.home_team, m.away_team];
    const list = teams.map((n) => `"${String(n).replace(/"/g, "")}"`).join(",");
    const [{ data: results }, { data: fixtures }] = await Promise.all([
      admin.from("match_results").select("kickoff, home_team, away_team, ft_home, ft_away, league")
        .or(`home_team.in.(${list}),away_team.in.(${list})`).lt("kickoff", m.commence_time)
        .order("kickoff", { ascending: false }).limit(12),
      admin.from("odds_events").select("id, commence_time, home_team, away_team, league")
        .or(`home_team.in.(${list}),away_team.in.(${list})`)
        .gte("commence_time", new Date(kickoff - 5 * 86400000).toISOString())
        .lte("commence_time", new Date(kickoff + 8 * 86400000).toISOString())
        .neq("id", m.id).order("commence_time").limit(12),
    ]);
    const facts = [
      `Match : ${m.home_team} (domicile) – ${m.away_team} (extérieur), ${m.league ?? "compétition inconnue"}${m.country ? ` (${m.country})` : ""}, ${day(m.commence_time)}.`,
      `Forme ${m.home_team} : ${formFr(m.home_form)}${m.home_rank ? `, ${m.home_rank}e du championnat` : ""}.`,
      `Forme ${m.away_team} : ${formFr(m.away_form)}${m.away_rank ? `, ${m.away_rank}e du championnat` : ""}.`,
      results?.length
        ? `Derniers résultats connus : ${results.map((r: any) => `${r.home_team} ${r.ft_home}-${r.ft_away} ${r.away_team} (${day(r.kickoff)}${r.league ? `, ${r.league}` : ""})`).join(" ; ")}.`
        : "Derniers résultats détaillés : non disponibles.",
      fixtures?.length
        ? `Autres matchs des deux équipes autour de cette date : ${fixtures.map((f: any) => `${f.home_team} – ${f.away_team} (${day(f.commence_time)}${f.league ? `, ${f.league}` : ""})`).join(" ; ")}.`
        : "Calendrier proche : rien d'autre de connu.",
    ].join("\n");

    // Stats détaillées, face-à-face, absents (source gratuite, en cache ; absente = l'analyse se fait sans)
    let ctx: MatchContext | null = null;
    let why = "";
    if (hasGeminiKey()) {
      try {
        ctx = parseGeminiContext(await callGeminiSearch(`Match : ${m.home_team} (domicile) – ${m.away_team} (extérieur), ${m.league ?? ""}${m.country ? ` (${m.country})` : ""}, ${day(m.commence_time)}.`));
        if (!ctx) why = "rien de fiable trouvé";
      } catch (e) { why = errorMessage(e).slice(0, 120); }
    } else why = "recherche indisponible";
    const { brief, model } = await writeBrief(`${facts}\n${contextFacts(ctx, m.home_team, m.away_team, why)}`);
    if (!brief) throw new Error("Fiche illisible");
    brief.context = ctx;
    if (!ctx && why) brief.context_note = why;
    const now = new Date().toISOString();
    await admin.from("match_briefs").upsert({ event_id: eventId, data: brief, model, created_at: now });
    return json({ brief, generated_at: now });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
