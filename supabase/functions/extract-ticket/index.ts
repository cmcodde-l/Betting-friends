// Lit une capture d'écran de ticket (Winamax, Betclic, …) et la transforme en
// sélections structurées, rapprochées des matchs API-Football quand c'est possible.
import { errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { callClaude, hasClaudeKey, toolInput } from "../_shared/claude.ts";
import { ensureDay, fixturesForDay, hasFootballKey, rankFixtures, splitEventLabel, todayParis } from "../_shared/football.ts";

const MARKETS = ["1x2", "double_chance", "draw_no_bet", "over_under", "btts", "correct_score", "other"];

const TOOL = {
  name: "enregistrer_ticket",
  description: "Enregistre le contenu du ticket de pari lu sur la capture.",
  input_schema: {
    type: "object",
    properties: {
      is_ticket: { type: "boolean", description: "false si l'image n'est pas un ticket de pari" },
      bookmaker: { type: ["string", "null"], description: "Winamax, Betclic, Unibet, PMU, Parions Sport, ZEbet…" },
      kind: { type: "string", enum: ["simple", "combine", "systeme"] },
      stake: { type: ["number", "null"], description: "Mise en euros" },
      total_odds: { type: ["number", "null"], description: "Cote totale affichée" },
      potential_payout: { type: ["number", "null"], description: "Gain potentiel affiché" },
      selections: {
        type: "array",
        items: {
          type: "object",
          properties: {
            sport: { type: "string", description: "football, tennis, basketball, rugby…" },
            competition: { type: ["string", "null"] },
            home: { type: ["string", "null"], description: "Équipe/joueur à gauche ou à domicile, tel qu'affiché" },
            away: { type: ["string", "null"], description: "Équipe/joueur à droite ou à l'extérieur" },
            date: { type: ["string", "null"], description: "Date du match au format AAAA-MM-JJ si déductible" },
            time: { type: ["string", "null"], description: "Heure HH:MM si affichée" },
            market: { type: "string", enum: MARKETS },
            pick: {
              type: ["string", "null"],
              description:
                "1x2 : '1','X','2' ; double_chance : '1X','X2','12' ; draw_no_bet : '1','2' ; over_under : 'over' ou 'under' ; btts : 'yes' ou 'no' ; correct_score : 'D-E' (domicile-extérieur) ; other : null",
            },
            line: { type: ["number", "null"], description: "Ligne du plus/moins (ex. 2.5)" },
            label: { type: "string", description: "Le pari en français court, ex. « Lens gagne », « Plus de 2,5 buts », « Mbappé buteur »" },
            odds: { type: ["number", "null"] },
          },
          required: ["sport", "market", "label"],
        },
      },
    },
    required: ["is_ticket", "kind", "selections"],
  },
};

function prompt(today: string): string {
  return `Tu lis une capture d'écran d'un ticket de paris sportifs (Winamax, Betclic, Unibet, PMU, Parions Sport, etc.).
Nous sommes le ${today} (heure de Paris) : convertis « Aujourd'hui », « Demain », « Dim. 14 déc. » en date AAAA-MM-JJ.
Pour chaque sélection :
- home / away : les deux équipes (ou joueurs) dans l'ordre affiché.
- market : '1x2' pour le résultat du match (pick '1' = victoire de home, 'X' = nul, '2' = victoire de away) ;
  'double_chance' ; 'draw_no_bet' (remboursé si match nul) ; 'over_under' UNIQUEMENT pour le total de buts/points du match entier ;
  'btts' pour « les deux équipes marquent » ; 'correct_score' pour un score exact ; 'other' pour tout le reste
  (buteur, handicap, mi-temps, corners, cartons, total d'une seule équipe, tennis en sets, etc.).
- label : le pari en français court, compréhensible par un ami.
- odds : la cote de la sélection, seulement si elle est lisible.
N'invente rien : mets null quand une information n'apparaît pas. Si plusieurs sélections, kind = 'combine'.`;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);
  if (!hasClaudeKey()) {
    return json({ error: "La lecture automatique n'est pas encore activée (clé Claude manquante). Saisis le ticket à la main." }, 503);
  }

  try {
    const { image, media_type } = await req.json();
    if (typeof image !== "string" || image.length < 100) return json({ error: "Image manquante" }, 400);
    if (image.length > 7_000_000) return json({ error: "Image trop lourde (5 Mo max)" }, 413);
    const type = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(media_type) ? media_type : "image/jpeg";

    const today = todayParis();
    const data = await callClaude({
      max_tokens: 2500,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL.name },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: type, data: image } },
            { type: "text", text: prompt(today) },
          ],
        },
      ],
    });
    const ticket = toolInput(data, TOOL.name);
    if (!ticket || ticket.is_ticket === false) {
      return json({ error: "Je ne vois pas de ticket de pari sur cette image." }, 422);
    }

    // Rapprochement des sélections foot avec les matchs API-Football
    const selections: any[] = [];
    const dayCache = new Map<string, any[]>();
    for (const [i, s] of (ticket.selections ?? []).entries()) {
      const sel: any = {
        position: i,
        sport: (s.sport ?? "football").toLowerCase(),
        competition: s.competition ?? null,
        event_label: [s.home, s.away].filter(Boolean).join(" - ") || s.label,
        market: MARKETS.includes(s.market) ? s.market : "other",
        pick: s.pick ?? null,
        line: s.line ?? null,
        label: s.label,
        odds: s.odds ?? null,
        date: s.date ?? null,
        time: s.time ?? null,
        fixture: null,
        candidates: [],
      };
      if (hasFootballKey() && sel.sport === "football") {
        const teams = s.home && s.away ? [s.home, s.away] : splitEventLabel(sel.event_label);
        const days = s.date ? [s.date] : [today];
        for (const day of days) {
          try {
            if (!dayCache.has(day)) {
              await ensureDay(day);
              dayCache.set(day, await fixturesForDay(day));
            }
          } catch (e) {
            console.error("fixtures", errorMessage(e));
            dayCache.set(day, []);
          }
          if (teams) {
            const ranked = rankFixtures(teams[0], teams[1], dayCache.get(day) ?? []);
            sel.candidates = ranked.map((c) => ({ ...c.fixture, score: Math.round(c.score * 100) / 100 }));
            if (ranked[0] && ranked[0].score >= 0.6) sel.fixture = ranked[0].fixture;
          }
        }
      }
      selections.push(sel);
    }

    return json({
      bookmaker: ticket.bookmaker ?? null,
      kind: ["simple", "combine", "systeme"].includes(ticket.kind) ? ticket.kind : selections.length > 1 ? "combine" : "simple",
      stake: ticket.stake ?? null,
      total_odds: ticket.total_odds ?? null,
      potential_payout: ticket.potential_payout ?? null,
      selections,
      football_data: hasFootballKey(),
    });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
