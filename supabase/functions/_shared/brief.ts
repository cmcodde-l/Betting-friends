// Fiche d'un match : schéma, consigne, mise en forme et lecture de la réponse de l'IA.
export type Brief = {
  home: string;
  away: string;
  match: string;
  pick: "1" | "X" | "2";
  confidence: "faible" | "moyenne" | "forte";
  reasons: string[];
  caution: string;
};

export const BRIEF_SCHEMA = {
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
};

export const BRIEF_SYSTEM = `Tu es un analyste football qui écrit en français pour un groupe d'amis qui composent ensemble un ticket 1N2.
Règles :
- N'utilise jamais les cotes des bookmakers : ta lecture repose sur le sport.
- Appuie-toi d'abord sur les données récentes fournies (forme, classement, derniers résultats, calendrier), puis sur ta connaissance générale des clubs (identité, style, niveau habituel, ambitions).
- Tes connaissances peuvent dater de plus d'un an : ne cite pas de joueur, d'entraîneur, de blessure ou de transfert précis. Si tu connais mal une équipe, dis-le en quelques mots et appuie-toi sur les données.
- Forme « V N D » : V = victoire, N = nul, D = défaite (5 derniers matchs).
- Un match rapproché avant ou après (coupe d'Europe, coupe nationale) peut entraîner de la fatigue ou une rotation.
- Ton direct et concret, phrases courtes, pas de jargon. Recommandation honnête : si le match est indécis, dis-le et baisse la confiance.`;

const clip = (s: unknown, n = 600) => String(s ?? "").trim().slice(0, n);

// Lit la réponse (JSON, éventuellement entouré de ```), vérifie les champs, renvoie null si inutilisable.
export function parseBrief(text: string): Brief | null {
  let raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a === -1 || b <= a) return null;
  raw = raw.slice(a, b + 1);
  let o: any;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  const pick = String(o?.pick ?? "").toUpperCase() === "N" ? "X" : String(o?.pick ?? "").toUpperCase();
  if (pick !== "1" && pick !== "X" && pick !== "2") return null;
  const confidence = ["faible", "moyenne", "forte"].includes(o?.confidence) ? o.confidence : "moyenne";
  const reasons = (Array.isArray(o?.reasons) ? o.reasons : []).map((r: unknown) => clip(r, 200)).filter(Boolean).slice(0, 4);
  if (reasons.length === 0 || !o?.match) return null;
  return {
    home: clip(o.home), away: clip(o.away), match: clip(o.match, 800),
    pick, confidence, reasons, caution: clip(o.caution, 300),
  };
}
