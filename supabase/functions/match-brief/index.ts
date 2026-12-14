// Fiche d'un match rédigée par Claude : les deux équipes, le match et une recommandation
// (1, N ou 2), sans utiliser les cotes. Appuyée sur ses connaissances des clubs et sur les
// données à jour du catalogue : forme, classement, derniers résultats, calendrier.
// Mise en cache par match (partagée par tous les groupes).
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { callClaude, claudeModel, hasClaudeKey, toolInput } from "../_shared/claude.ts";

const FRESH = 12 * 3600000; // une fiche sert 12 h avant le match ; après, elle est figée

const TOOL = {
  name: "fiche_match",
  description: "Fiche courte d'un match de foot pour un groupe d'amis qui fait un ticket 1N2.",
  input_schema: {
    type: "object",
    properties: {
      home: { type: "string", description: "L'équipe à domicile en 1 ou 2 phrases : identité, niveau, dynamique." },
      away: { type: "string", description: "L'équipe à l'extérieur en 1 ou 2 phrases." },
      match: { type: "string", description: "Le match en 2 ou 3 phrases : enjeu, rapport de forces, contexte (calendrier)." },
      pick: { type: "string", enum: ["1", "X", "2"], description: "1 = victoire à domicile, X = nul, 2 = victoire à l'extérieur." },
      confidence: { type: "string", enum: ["faible", "moyenne", "forte"] },
      reasons: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4, description: "Raisons courtes (une ligne chacune)." },
      caution: { type: "string", description: "Le principal point de vigilance, en une phrase." },
    },
    required: ["home", "away", "match", "pick", "confidence", "reasons", "caution"],
  },
};

const SYSTEM = `Tu es un analyste football qui écrit en français pour un groupe d'amis qui composent ensemble un ticket 1N2.
Règles :
- N'utilise jamais les cotes des bookmakers : ta lecture repose sur le sport.
- Appuie-toi sur tes connaissances des clubs (identité, style, niveau habituel, ambitions) et surtout sur les données récentes fournies (forme, classement, derniers résultats, calendrier).
- Tes connaissances peuvent dater : ne cite pas de joueur, d'entraîneur, de blessure ou de transfert précis. Si tu connais mal une équipe, dis-le en quelques mots et appuie-toi sur les données.
- Forme « V N D » : V = victoire, N = nul, D = défaite (5 derniers matchs).
- Un match rapproché avant ou après (coupe d'Europe, coupe nationale) peut entraîner de la fatigue ou une rotation.
- Ton direct et concret, phrases courtes, pas de jargon. Recommandation honnête : si le match est indécis, dis-le et baisse la confiance.`;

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
    const { data: ev } = await admin
      .from("odds_events")
      .select("id, league, country, commence_time, home_team, away_team, home_form, away_form, home_rank, away_rank")
      .eq("id", eventId)
      .maybeSingle();
    const m = ev ?? {
      id: eventId, league: body.league ?? null, country: body.country ?? null, commence_time: body.kickoff,
      home_team: body.home, away_team: body.away, home_form: null, away_form: null, home_rank: null, away_rank: null,
    };
    if (!m.home_team || !m.away_team || !m.commence_time) return json({ error: "Match introuvable" }, 404);
    const kickoff = Date.parse(m.commence_time);
    if (cached && (Date.now() - Date.parse(cached.created_at) < FRESH || Date.now() > kickoff)) {
      return json({ brief: cached.data, generated_at: cached.created_at });
    }
    if (!hasClaudeKey()) return json({ brief: null, reason: "no_key" });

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

    const data = await callClaude({
      model: Deno.env.get("CLAUDE_BRIEF_MODEL") ?? claudeModel(),
      max_tokens: 900,
      system: SYSTEM,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL.name },
      messages: [{ role: "user", content: `Rédige la fiche de ce match.\n\n${facts}` }],
    });
    const brief = toolInput(data, TOOL.name);
    if (!brief?.pick) throw new Error("Fiche illisible");
    const now = new Date().toISOString();
    await admin.from("match_briefs").upsert({ event_id: eventId, data: brief, model: data?.model ?? claudeModel(), created_at: now });
    return json({ brief, generated_at: now });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
