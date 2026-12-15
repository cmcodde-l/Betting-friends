// Lit la capture d'un ticket déjà joué (Winamax, Betclic, Unibet…) avec Gemini et la rapproche
// des matchs du catalogue : le front propose ensuite de recréer le ticket dans le groupe.
// Seuls les paris « résultat du match » (1N2) du football sont repris ; le reste est signalé.
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { geminiBodies, geminiModel, geminiText, hasGeminiKey } from "../_shared/gemini.ts";
import { similarity, variantOf } from "../_shared/teams.ts";

const MARKETS = ["1x2", "double_chance", "draw_no_bet", "over_under", "btts", "correct_score", "other"];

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
          home: { type: "string", description: "Équipe ou joueur à gauche / à domicile, tel qu'affiché" },
          away: { type: "string", description: "Équipe ou joueur à droite / à l'extérieur" },
          competition: { type: "string", description: "Compétition si affichée, sinon vide" },
          date: { type: "string", description: "Date AAAA-MM-JJ si lisible ou déductible, sinon vide" },
          time: { type: "string", description: "Heure HH:MM si affichée, sinon vide" },
          market: { type: "string", enum: MARKETS, description: "1x2 = résultat du match ; double_chance ; draw_no_bet (remboursé si nul) ; over_under = total de buts du match entier ; btts = les deux équipes marquent ; correct_score = score exact ; other = tout le reste (buteur, handicap, mi-temps, corners, cartons, total d'une équipe, tennis…)" },
          pick: { type: "string", description: "1x2 : 1, X ou 2 (1 = victoire de home). double_chance : 1X, X2 ou 12. draw_no_bet : 1 ou 2. over_under : over ou under. btts : yes ou no. correct_score : D-E (buts home-away). other : vide." },
          line: { type: "number", description: "Ligne du plus/moins (ex. 2.5), 0 sinon" },
          label: { type: "string", description: "Le pari en français court, tel qu'affiché (ex. « Plus de 2,5 buts », « Mbappé buteur »)" },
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
Reprends TOUTES les sélections du ticket, quel que soit le type de pari. Recopie les deux équipes (ou joueurs) dans l'ordre affiché et choisis le marché le plus précis.
N'invente rien : laisse vide ou 0 ce qui n'est pas lisible.`;

// Heure de Paris (date AAAA-MM-JJ + HH:MM) → instant UTC, en tenant compte de l'heure d'été
function parisToMs(date: string, time: string): number {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return guess - (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute")) - guess);
}

// Le pari, normalisé selon son marché ; un marché mal lu devient « other » (jugé à la main)
function cleanBet(s: any): { market: string; pick: string; line: number | null } {
  let market = MARKETS.includes(s.market) ? s.market : "other";
  let pick = String(s.pick ?? "").trim();
  const line = Number(s.line) > 0 ? Number(s.line) : null;
  const up = pick.toUpperCase();
  if (market === "1x2") pick = up === "N" ? "X" : up;
  else if (market === "double_chance") pick = up === "X1" ? "1X" : up === "2X" ? "X2" : up === "21" ? "12" : up;
  else if (market === "draw_no_bet") pick = up;
  else if (market === "over_under") pick = pick.toLowerCase();
  else if (market === "btts") pick = pick.toLowerCase();
  else if (market === "correct_score") pick = pick.replace(/[:\s]/g, "-");
  const ok =
    (market === "1x2" && ["1", "X", "2"].includes(pick)) ||
    (market === "double_chance" && ["1X", "X2", "12"].includes(pick)) ||
    (market === "draw_no_bet" && ["1", "2"].includes(pick)) ||
    (market === "over_under" && ["over", "under"].includes(pick) && line !== null) ||
    (market === "btts" && ["yes", "no"].includes(pick)) ||
    (market === "correct_score" && /^\d+-\d+$/.test(pick));
  if (!ok) { market = "other"; pick = "other"; }
  return { market, pick, line: market === "over_under" ? line : null };
}

// Les équipes sont dans l'ordre inverse du catalogue : on inverse aussi le pari
function swapBet(market: string, pick: string): string {
  if (market === "1x2" || market === "draw_no_bet") return pick === "1" ? "2" : pick === "2" ? "1" : pick;
  if (market === "double_chance") return pick === "1X" ? "X2" : pick === "X2" ? "1X" : pick;
  if (market === "correct_score") return pick.split("-").reverse().join("-");
  return pick;
}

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
      const bet = cleanBet(s);
      const base = { home: String(s.home ?? "").slice(0, 80), away: String(s.away ?? "").slice(0, 80), label: String(s.label ?? "").slice(0, 140), odds: Number(s.odds) > 1 ? Number(s.odds) : null, competition: String(s.competition ?? "").slice(0, 80) || null, ...bet };
      // Heure du match lue sur le ticket (à défaut : aujourd'hui 20h)
      const day = /^\d{4}-\d\d-\d\d$/.test(s.date ?? "") ? s.date : today();
      const when = parisToMs(day, /^\d\d:\d\d$/.test(s.time ?? "") ? s.time : "20:00");
      const hasTime = /^\d{4}-\d\d-\d\d$/.test(s.date ?? "");
      let best: any = null, bestScore = 0, swapped = false;
      for (const e of list) {
        const okD = variantOf(e.home_team) === variantOf(base.home) && variantOf(e.away_team) === variantOf(base.away);
        const okR = variantOf(e.home_team) === variantOf(base.away) && variantOf(e.away_team) === variantOf(base.home);
        const direct = okD ? (similarity(base.home, e.home_team) + similarity(base.away, e.away_team)) / 2 : 0;
        const rev = okR ? (similarity(base.home, e.away_team) + similarity(base.away, e.home_team)) / 2 : 0;
        const sc = Math.max(direct, rev);
        if (sc < 0.6) continue;
        const near = hasTime ? Math.abs(Date.parse(e.commence_time) - when) <= 30 * 3600000 : true;
        const total = sc + (near ? 0.2 : -0.3);
        if (total > bestScore) { best = e; bestScore = total; swapped = rev > direct; }
      }
      if (best && bestScore >= 0.6) {
        const pick = swapped ? swapBet(bet.market, bet.pick) : bet.pick;
        const started = Date.parse(best.commence_time) - 5 * 60000 < now;
        return { ...base, pick, status: started ? "started" : "ok", matched: true, kickoff: best.commence_time, event: best };
      }
      // Hors catalogue : le pari est repris tel quel et se juge à la main
      return { ...base, status: when - 5 * 60000 < now ? "started" : "ok", matched: false, kickoff: new Date(when).toISOString(), event: null };
    });
    return json({ bookmaker: t.bookmaker || null, stake: Number(t.stake) > 0 ? Number(t.stake) : null, selections });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
