// Appels à l'API Gemini (fiches de match). Réponse JSON imposée par un schéma.
export function hasGeminiKey(): boolean {
  return !!Deno.env.get("GEMINI_API_KEY");
}

export function geminiModel(): string {
  return Deno.env.get("GEMINI_BRIEF_MODEL") ?? "gemini-4-hydrogen";
}

type Json = Record<string, unknown>;

// Le champ qui porte le schéma a changé d'une version de l'API à l'autre : on essaie les deux
// écritures, puis un simple « réponds en JSON » dans le prompt si le schéma est refusé.
// Gemini 4 Hydrogen réfléchit à fond par défaut (niveau « high ») : pour une fiche de match on le met sur « low »,
// ce qui garde la qualité et coûte beaucoup moins. Les jetons de réflexion comptent dans maxOutputTokens.
const THINK = { thinkingConfig: { thinkingLevel: "low" } };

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
