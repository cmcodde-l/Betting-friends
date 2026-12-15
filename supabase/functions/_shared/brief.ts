import type { MatchContext } from "./context.ts";
// Fiche d'un match : schéma, consigne, mise en forme et lecture de la réponse de l'IA.
export type Brief = {
  home: string;
  away: string;
  match: string;
  pick: "1" | "X" | "2";
  confidence: "faible" | "moyenne" | "forte";
  reasons: string[];
  caution: string;
  goals?: string; // tendance de buts (match ouvert ou fermé…)
  context?: MatchContext | null; // stats, face-à-face, absents : données de la source, pas écrites par l'IA
  context_note?: string; // pourquoi le contexte manque (source absente, quota…)
};

export const BRIEF_SCHEMA = {
  type: "object",
  properties: {
    home: { type: "string", description: "L'équipe à domicile en 1 ou 2 phrases : identité, niveau, dynamique." },
    away: { type: "string", description: "L'équipe à l'extérieur en 1 ou 2 phrases." },
    match: { type: "string", description: "Le match en 2 ou 3 phrases : enjeu, rapport de forces, contexte (calendrier)." },
    pick: { type: "string", enum: ["1", "X", "2"], description: "1 = victoire à domicile, X = nul, 2 = victoire à l'extérieur." },
    confidence: { type: "string", enum: ["faible", "moyenne", "forte"] },
    reasons: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 5, description: "Raisons courtes (une ligne chacune), chiffrées quand les données le permettent." },
    goals: { type: "string", description: "Tendance de buts en une phrase (match ouvert ou fermé, les deux équipes marquent ou non), d'après les stats fournies." },
    caution: { type: "string", description: "Le principal point de vigilance, en une phrase." },
  },
  required: ["home", "away", "match", "pick", "confidence", "reasons", "caution"],
};

export const BRIEF_SYSTEM = `Tu es un analyste football qui écrit en français pour un groupe d'amis qui composent ensemble un ticket 1N2.
Règles :
- N'utilise jamais les cotes des bookmakers : ta lecture repose sur le sport.
- Appuie-toi d'abord sur les données fournies (forme, classement, stats de buts, domicile/extérieur, face-à-face, absents, calendrier), puis sur ta connaissance générale des clubs (identité, style, niveau habituel, ambitions).
- Cite des chiffres précis tirés des données fournies (buts par match, matchs sans encaisser, bilan des face-à-face…).
- Absents : tu peux citer UNIQUEMENT les joueurs de la liste « Absents » fournie, en tenant compte de leur poste et de leur poids dans l'équipe (un titulaire absent pèse plus qu'un remplaçant). Si la liste est indisponible, ne parle d'aucun blessé et ne dis pas qu'il n'y en a pas.
- Tes connaissances peuvent dater de plus d'un an : ne cite pas d'entraîneur, de blessure ou de transfert de mémoire. Si tu connais mal une équipe, dis-le en quelques mots et appuie-toi sur les données.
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
  const reasons = (Array.isArray(o?.reasons) ? o.reasons : []).map((r: unknown) => clip(r, 220)).filter(Boolean).slice(0, 5);
  if (reasons.length === 0 || !o?.match) return null;
  return {
    home: clip(o.home), away: clip(o.away), match: clip(o.match, 800),
    pick, confidence, reasons, caution: clip(o.caution, 300),
    ...(clip(o.goals, 240) ? { goals: clip(o.goals, 240) } : {}),
  };
}
