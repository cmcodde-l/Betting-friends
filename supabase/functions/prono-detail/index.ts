// Analyse détaillée d'un prono (à la demande, mise en cache) : pronostic principal argumenté avec des chiffres,
// paris complémentaires et score envisagé. Gemini utilise la recherche Google ; sans elle, il reste prudent et le dit.
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { geminiModel, geminiText } from "../_shared/gemini.ts";

const SYSTEM = `Tu es un analyste football qui rédige une analyse de match détaillée en français pour un groupe d'amis parieurs.
Méthode : utilise la recherche Google pour trouver des informations À JOUR : classement, forme récente, moyennes de buts marqués et encaissés, derniers face-à-face (scores), joueurs clés actuels de chaque équipe, absents annoncés.
Règles strictes :
- Chaque chiffre, score, classement ou nom de joueur doit venir des résultats de recherche. Si tu ne trouves pas une information, ne la mentionne pas : n'invente rien et ne cite aucun joueur de mémoire.
- Sois concret et chiffré (classement, séries, moyennes de buts, scores des confrontations), pas de généralités.
- Le pronostic principal doit rester cohérent avec les probabilités fournies (elles viennent d'un modèle calibré) ; explique-le, ne le contredis pas sauf élément majeur trouvé.
- Donne 3 ou 4 informations clés PERTINENTES pour ce match précis (par ordre d'importance) : par exemple la dynamique récente et les séries, la solidité à domicile ou à l'extérieur, les moyennes de buts marqués et encaissés, les derniers face-à-face, l'enjeu au classement, les joueurs clés ou absents annoncés. Chaque information a un titre court et un texte chiffré d'une ou deux phrases. Pas de remplissage : écarte ce qui n'est pas utile pour juger le match.
- Les données du message (« Nos données ») sont fiables mais portent sur un petit échantillon : indique-le si tu t'appuies dessus. Ne propose aucun pari complémentaire et n'invente aucune cote.
- Score exact : une ou deux hypothèses plausibles, présentées comme des hypothèses.
- Style direct, phrases courtes, sans formule de politesse.
Réponds uniquement par un objet JSON, sans texte autour, de cette forme :
{"intro":"1 phrase de synthèse","main":{"bet":"ex. Victoire d'Al-Qadsiah (2)","why":"2 à 4 phrases chiffrées"},"facts":[{"title":"ex. Série en cours","text":"1 à 2 phrases chiffrées"}],"score":{"text":"ex. 1-3 ou 0-2","why":"1 phrase"},"found":true}
"found" vaut false si tu n'as presque rien trouvé de fiable.`;

const day = (iso: string) => new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const pct = (x: number) => Math.round(Number(x) * 100);

const formFr = (f?: string | null) => (f ? [...f].map((c) => (c === "W" ? "V" : c === "D" ? "N" : "D")).join(" ") : "inconnue");
function ownData(facts: any, home: string, away: string): string {
  const out: string[] = [];
  for (const t of [home, away]) {
    const x = facts?.teams?.[t];
    if (!x) continue;
    out.push(`${t} : ${x.n} match(s) enregistré(s), ${x.w}V ${x.d}N ${x.l}D, buts ${x.gf_avg} marqués / ${x.ga_avg} encaissés par match, plus de 2,5 buts ${x.over25}/${x.n}, deux équipes marquent ${x.btts}/${x.n}, sans encaisser ${x.clean}/${x.n}. Derniers : ${(x.last ?? []).map((m: any) => `${m.home ? "dom." : "ext."} ${m.opp} ${m.score}`).join(" ; ")}.`);
  }
  if (facts?.h2h?.length) out.push(`Face-à-face enregistrés : ${facts.h2h.map((m: any) => `${m.date} ${m.home} ${m.score} ${m.away}`).join(" ; ")}.`);
  return out.length ? `Nos données (petit échantillon, matchs suivis par l'application) :\n${out.join("\n")}` : "";
}

async function generate(user: string): Promise<{ data: any; grounded: boolean; model: string }> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Clé Gemini absente");
  const models = [...new Set([Deno.env.get("GEMINI_SEARCH_MODEL") ?? "gemini-2.5-flash", "gemini-3-flash", geminiModel()])];
  let last = "";
  const call = async (model: string, grounded: boolean) => {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: grounded ? SYSTEM : SYSTEM + "\nATTENTION : la recherche est indisponible. N'utilise que les données du message ; pas de chiffres ni de joueurs de mémoire. Reste général mais honnête, et mets \"found\": false." }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        ...(grounded ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: { maxOutputTokens: 3500, temperature: 0.2 },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { last = `${model} : ${data?.error?.message ?? res.status}`; return { status: res.status, text: "" }; }
    return { status: 200, text: geminiText(data) };
  };
  const parse = (t: string) => { const o = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)); if (!o?.main?.bet) throw new Error("réponse incomplète"); return o; };
  for (const model of models) {
    const r = await call(model, true);
    if (r.text) { try { return { data: parse(r.text), grounded: true, model }; } catch (e) { last = errorMessage(e); } }
    if (![200, 400, 404, 429].includes(r.status)) break;
  }
  const r = await call(geminiModel(), false);
  if (r.text) { try { const d = parse(r.text); d.found = false; return { data: d, grounded: false, model: geminiModel() }; } catch (e) { last = errorMessage(e); } }
  throw new Error(last || "analyse indisponible");
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const user = await requireUser(req);
  if (!user) return json({ error: "Accès refusé" }, 401);
  try {
    const { event_id } = await req.json().catch(() => ({}));
    if (!event_id) return json({ error: "Match manquant" }, 400);
    const { data: have } = await admin.from("prono_details").select("data, grounded").eq("event_id", event_id).maybeSingle();
    if (have) return json(have);
    const { data: p } = await admin.from("model_predictions").select("*").eq("event_id", event_id).maybeSingle();
    if (!p) return json({ error: "Prono introuvable" }, 404);
    if (Date.parse(p.kickoff) < Date.now() - 3 * 3600000) return json({ error: "Match terminé" }, 400);
    const { data: ev } = await admin.from("odds_events").select("home_form, away_form, home_rank, away_rank").eq("id", event_id).maybeSingle();
    const { data: facts } = await admin.rpc("match_facts", { p_home: p.home, p_away: p.away });
    const mk = p.market;
    const prompt = [
      `Match : ${p.home} (domicile) – ${p.away} (extérieur), ${p.league ?? "compétition inconnue"}${p.country ? ` (${p.country})` : ""}, ${day(p.kickoff)}.`,
      `Probabilités du modèle : victoire ${p.home} ${pct(p.p1)} %, nul ${pct(p.px)} %, victoire ${p.away} ${pct(p.p2)} %. Pronostic retenu : ${p.pick === "1" ? p.home : p.pick === "2" ? p.away : "match nul"}.`,
      mk ? `Probabilités implicites du bookmaker : ${pct(mk.p1)} / ${pct(mk.px)} / ${pct(mk.p2)} %.` : "",
      ev?.home_rank || ev?.away_rank ? `Classements connus : ${p.home} ${ev.home_rank ?? "?"}e, ${p.away} ${ev.away_rank ?? "?"}e.` : "",
      ev?.home_form || ev?.away_form ? `Forme récente (du plus récent au plus ancien) : ${p.home} ${formFr(ev.home_form)} ; ${p.away} ${formFr(ev.away_form)}.` : "",
      ownData(facts, p.home, p.away),
      `Analyse courte déjà publiée : ${p.analysis?.summary ?? ""}`,
      "Rédige l'analyse détaillée.",
    ].filter(Boolean).join("\n");
    const out = await generate(prompt);
    await admin.from("prono_details").upsert({ event_id, data: out.data, grounded: out.grounded, model: out.model }, { onConflict: "event_id", ignoreDuplicates: true });
    return json({ data: out.data, grounded: out.grounded });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
