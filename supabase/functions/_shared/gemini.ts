// Appels à l'API Gemini (fiches de match). Réponse JSON imposée par un schéma.
export function hasGeminiKey(): boolean {
  return !!Deno.env.get("GEMINI_API_KEY");
}

export function geminiModel(): string {
  return Deno.env.get("GEMINI_BRIEF_MODEL") ?? "gemini-3.1-flash-lite";
}

type Json = Record<string, unknown>;

// Le champ qui porte le schéma a changé d'une version de l'API à l'autre : on essaie les deux
// écritures, puis un simple « réponds en JSON » dans le prompt si le schéma est refusé.
// Réflexion au minimum : une fiche de match n'a pas besoin de raisonner longuement, et les jetons de réflexion se paient.
// Si le modèle refuse ce réglage, la 2e écriture de la requête n'en demande aucun.
const THINK = { thinkingConfig: { thinkingLevel: "minimal" } };

export function geminiBodies(opts: { system: string; user: string; schema: Json; maxTokens: number }): Json[] {
  const base = {
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: "user", parts: [{ text: opts.user }] }],
  };
  return [
    { ...base, generationConfig: { maxOutputTokens: opts.maxTokens, temperature: 0.4, ...THINK, responseMimeType: "application/json", responseJsonSchema: opts.schema } },
    { ...base, generationConfig: { maxOutputTokens: opts.maxTokens, temperature: 0.4, responseMimeType: "application/json", responseJsonSchema: opts.schema } },
    { ...base, generationConfig: { maxOutputTokens: opts.maxTokens, temperature: 0.4, responseFormat: { text: { mimeType: "application/json", schema: opts.schema } } } },
    {
      ...base,
      contents: [{ role: "user", parts: [{ text: `${opts.user}\n\nRéponds uniquement par un objet JSON de cette forme (sans texte autour) :\n${JSON.stringify(opts.schema)}` }] }],
      generationConfig: { maxOutputTokens: opts.maxTokens, temperature: 0.4, responseMimeType: "application/json" },
    },
  ];
}

export function geminiText(data: any): string {
  return (data?.candidates?.[0]?.content?.parts ?? []).filter((p: any) => typeof p.text === "string" && !p.thought).map((p: any) => p.text).join("").trim();
}

export async function callGeminiJson(opts: { system: string; user: string; schema: Json; maxTokens?: number; model?: string }): Promise<{ text: string; model: string }> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Clé Gemini absente (secret GEMINI_API_KEY)");
  const model = opts.model ?? geminiModel();
  const bodies = geminiBodies({ system: opts.system, user: opts.user, schema: opts.schema, maxTokens: opts.maxTokens ?? 3000 });
  let last = "";
  for (const body of bodies) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const text = geminiText(data);
      if (text) return { text, model };
      last = data?.promptFeedback?.blockReason ? `réponse bloquée (${data.promptFeedback.blockReason})` : "réponse vide";
      continue;
    }
    last = data?.error?.message ?? String(res.status);
    // Mauvaise requête : on tente l'écriture suivante. Autre erreur (clé, quota, facturation) : inutile d'insister.
    if (res.status !== 400 || /api key|API_KEY/i.test(last)) break;
  }
  throw new Error("Gemini : " + last);
}

export const CONTEXT_SYSTEM = `Tu es un assistant de données football. Utilise la recherche Google pour trouver des informations À JOUR sur le match demandé.
Règles strictes :
- Ne renseigne que ce que tu as réellement trouvé dans les résultats de recherche. Sinon mets null. N'invente et ne déduis rien de mémoire.
- "absences" : blessés, suspendus et incertains annoncés pour CE match, pour chaque équipe. Pour chaque joueur : name, position (Gardien, Défenseur, Milieu ou Attaquant), status (Blessé, Suspendu ou Incertain), reason (en français, court), role (titulaire, rotation ou peu utilisé selon son temps de jeu cette saison). Si tu n'as pas trouvé de liste fiable, mets "absences": null (et NON des listes vides). Listes vides seulement si des sources disent qu'il n'y a aucun absent.
- Stats de la saison en cours dans le championnat : gf/ga = buts marqués/encaissés par match, venue_* = à domicile pour l'équipe à domicile et à l'extérieur pour l'autre, clean_sheets_pct et failed_to_score_pct sur ce même lieu, form = 5 derniers matchs (W victoire, D nul, L défaite, du plus ancien au plus récent).
- h2h : derniers face-à-face (home_wins = victoires de l'équipe à domicile pour ce match).
Réponds uniquement par un objet JSON, sans texte autour.`;

export const CONTEXT_SHAPE = `{"home":{"form":"WDLWW","played":0,"wins":0,"draws":0,"losses":0,"gf":0,"ga":0,"venue_played":0,"venue_gf":0,"venue_ga":0,"clean_sheets_pct":0,"failed_to_score_pct":0,"formation":"4-3-3"},"away":{…même forme…},"h2h":{"n":0,"home_wins":0,"draws":0,"away_wins":0,"avg_goals":0,"last":[{"date":"2025-01-31","home":"","away":"","score":"2-1"}]},"absences":{"home":[{"name":"","position":"","status":"","reason":"","role":""}],"away":[]}}`;

// Recherche Google intégrée à Gemini : stats, face-à-face et absents. Renvoie le texte JSON brut (ou une erreur gérée par l'appelant).
export async function callGeminiSearch(user: string): Promise<string> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Clé Gemini absente");
  // Le quota de la recherche Google est propre à chaque modèle : on essaie d'abord un modèle qui en a un gratuit, puis le modèle des fiches.
  const models = [...new Set([Deno.env.get("GEMINI_SEARCH_MODEL") ?? "gemini-2.5-flash", "gemini-3-flash", geminiModel()])];
  let last = "";
  for (const model of models) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: CONTEXT_SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: `${user}\n\nForme attendue de la réponse (null pour ce qui est introuvable) :\n${CONTEXT_SHAPE}` }] }],
        tools: [{ google_search: {} }],
        generationConfig: { maxOutputTokens: 3000, temperature: 0.1 },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { const t = geminiText(data); if (t) return t; last = "réponse vide"; continue; }
    last = `${model} : ${data?.error?.message ?? res.status}`;
    if (![400, 404, 429].includes(res.status)) break;
  }
  throw new Error(last);
}
