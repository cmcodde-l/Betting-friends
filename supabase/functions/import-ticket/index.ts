// Lit la capture d'un ticket déjà joué (Winamax, Betclic, Unibet…) avec Gemini et la rapproche
// des matchs du catalogue : le front propose ensuite de recréer le ticket dans le groupe.
// Seuls les paris « résultat du match » (1N2) du football sont repris ; le reste est signalé.
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { geminiBodies, geminiModel, geminiText, hasGeminiKey } from "../_shared/gemini.ts";
import { similarity, variantOf } from "../_shared/teams.ts";

const SCHEMA = {
  type: "object",
  properties: {
    is_ticket: { type: "boolean", description: "false si l'image n'est pas un ticket de pari sportif" },
    bookmaker: { type: "string", description: "Winamax, Betclic, Unibet, PMU, Parions Sport… ou vide" },
    stake: { type: "number", description: "Mise en euros, 0 si illisible" },
    selections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          home: { type: "string", description: "Équipe à domicile (la première), telle qu'affichée" },
          away: { type: "string", description: "Équipe à l'extérieur (la seconde)" },
          date: { type: "string", description: "Date AAAA-MM-JJ si lisible ou déductible, sinon vide" },
          time: { type: "string", description: "Heure HH:MM si affichée, sinon vide" },
          market: { type: "string", enum: ["1x2", "other"], description: "1x2 = résultat du match (victoire domicile, nul, victoire extérieur). other = tout le reste (buts, buteur, double chance, handicap, mi-temps, score exact, tennis, etc.)" },
          pick: { type: "string", enum: ["1", "X", "2", ""], description: "Pour 1x2 : 1 victoire de home, X nul, 2 victoire de away. Vide sinon." },
          label: { type: "string", description: "Le pari en français court, tel qu'affiché (ex. « Plus de 2,5 buts »)" },
          odds: { type: "number", description: "Cote de la sélection, 0 si illisible" },
        },
        required: ["home", "away", "market", "label"],
      },
    },
  },
  required: ["is_ticket", "selections"],
};

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

const SYSTEM = `Tu lis la capture d'écran d'un ticket de paris sportifs. Nous sommes le ${today()} (heure de Paris) : convertis « Aujourd'hui », « Demain » ou « Dim. 14 déc. » en date AAAA-MM-JJ.
Pour chaque sélection, recopie les deux équipes dans l'ordre affiché. Marque market = "1x2" UNIQUEMENT pour le pari « résultat du match » ; tout le reste est "other".
N'invente rien : laisse vide ou 0 ce qui n'est pas lisible.`;

async function readImage(image: string, mime: string): Promise<any> {
  const key = Deno.env.get("GEMINI_API_KEY")!;
  const bodies = geminiBodies({ system: SYSTEM, user: "Lis ce ticket.", schema: SCHEMA, maxTokens: 3000 }).map((b: any) => ({
    ...b,
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data: image } }, ...b.contents[0].parts] }],
  }));
  let last = "";
  for (const body of bodies) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModel()}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const text = geminiText(data);
      const a = text.indexOf("{"), b = text.lastIndexOf("}");
      if (a !== -1 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch { last = "réponse illisible"; continue; } }
      last = "réponse vide";
      continue;
    }
    last = data?.error?.message ?? String(res.status);
    if (res.status !== 400 || /api key|API_KEY/i.test(last)) break;
  }
  throw new Error("Lecture impossible : " + last);
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Non connecté" }, 401);
  if (!hasGeminiKey()) return json({ error: "La lecture de capture n'est pas activée (clé Gemini manquante)." }, 503);
  try {
    const { image, media_type } = await req.json();
    if (typeof image !== "string" || image.length < 100) return json({ error: "Image manquante" }, 400);
    if (image.length > 7_000_000) return json({ error: "Image trop lourde" }, 413);
    const mime = ["image/jpeg", "image/png", "image/webp"].includes(media_type) ? media_type : "image/jpeg";
    const t = await readImage(image, mime);
    if (!t?.is_ticket || !Array.isArray(t.selections) || t.selections.length === 0) {
      return json({ error: "Je ne vois pas de ticket de pari sur cette image." }, 422);
    }
    const now = Date.now();
    const { data: events } = await admin
      .from("odds_events")
      .select("id, league, country, commence_time, home_team, away_team, odds")
      .gte("commence_time", new Date(now - 6 * 3600000).toISOString())
      .lte("commence_time", new Date(now + 14 * 86400000).toISOString())
      .limit(3000);
    const list = events ?? [];

    const selections = t.selections.slice(0, 30).map((s: any) => {
      const base = { home: String(s.home ?? ""), away: String(s.away ?? ""), label: String(s.label ?? ""), odds: Number(s.odds) > 1 ? Number(s.odds) : null };
      if (s.market !== "1x2" || !["1", "X", "2"].includes(s.pick)) return { ...base, status: "unsupported", pick: null, event: null };
      const when = s.date ? Date.parse(`${s.date}T${/^\d\d:\d\d$/.test(s.time ?? "") ? s.time : "12:00"}:00+01:00`) : NaN;
      let best: any = null, bestScore = 0, swapped = false;
      for (const e of list) {
        // Équipe réserve, jeunes ou féminine : pas la même que l'équipe première
        const okD = variantOf(e.home_team) === variantOf(base.home) && variantOf(e.away_team) === variantOf(base.away);
        const okR = variantOf(e.home_team) === variantOf(base.away) && variantOf(e.away_team) === variantOf(base.home);
        const direct = okD ? (similarity(base.home, e.home_team) + similarity(base.away, e.away_team)) / 2 : 0;
        const rev = okR ? (similarity(base.home, e.away_team) + similarity(base.away, e.home_team)) / 2 : 0;
        const sc = Math.max(direct, rev);
        if (sc < 0.6) continue;
        // La date lue départage deux matchs entre les mêmes équipes
        const near = Number.isFinite(when) ? Math.abs(Date.parse(e.commence_time) - when) <= 30 * 3600000 : true;
        const total = sc + (near ? 0.2 : -0.3);
        if (total > bestScore) { best = e; bestScore = total; swapped = rev > direct; }
      }
      if (!best || bestScore < 0.6) return { ...base, status: "not_found", pick: s.pick, event: null };
      // Si l'ordre est inversé sur l'image, le 1 et le 2 le sont aussi
      const pick = swapped ? (s.pick === "1" ? "2" : s.pick === "2" ? "1" : "X") : s.pick;
      const started = Date.parse(best.commence_time) - 5 * 60000 < now;
      return { ...base, status: started ? "started" : "ok", pick, event: best };
    });
    return json({ bookmaker: t.bookmaker || null, stake: Number(t.stake) > 0 ? Number(t.stake) : null, selections });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
