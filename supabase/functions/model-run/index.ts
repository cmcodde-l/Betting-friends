// « Mes pronos » : chaque passage (cron) règle les pronos dont le match est fini, tire des leçons des erreurs,
// met à jour le bilan fourni à l'IA, puis pronostique (probabilités 1/N/2) les matchs des 48 prochaines heures.
// Le prono est écrit AVANT le match et ne change plus. Gemini n'utilise pas les cotes : on les garde à part
// pour mesurer si l'IA fait mieux ou moins bien que le bookmaker.
import { admin, errorMessage, json, preflight, requireUser } from "../_shared/http.ts";
import { callGeminiJson, hasGeminiKey } from "../_shared/gemini.ts";

const BATCH = 5;
const MAX_NEW = 10;
const HORIZON_H = 48;
const BOOKS = ["winamax_fr", "betclic_fr", "unibet_fr"];

type Ev = { id: string; league: string | null; country: string | null; commence_time: string; home_team: string; away_team: string; odds: any; home_form: string | null; away_form: string | null; home_rank: number | null; away_rank: number | null };

const day = (iso: string) => new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const formFr = (f?: string | null) => (f ? [...f].map((c) => (c === "W" ? "V" : c === "D" ? "N" : "D")).join(" ") : "inconnue");
const pct = (x: number) => Math.round(x * 100);

// Probabilités du bookmaker sans sa marge (1/cote, ramenées à 100 %)
function marketOf(odds: any): { p1: number; px: number; p2: number; book: string; odds: Record<string, number> } | null {
  for (const book of BOOKS) {
    const o = odds?.[book];
    const a = Number(o?.["1"]), x = Number(o?.["X"]), b = Number(o?.["2"]);
    if (a > 1 && x > 1 && b > 1) {
      const q = [1 / a, 1 / x, 1 / b], s = q[0] + q[1] + q[2];
      return { p1: q[0] / s, px: q[1] / s, p2: q[2] / s, book, odds: { "1": a, X: x, "2": b } };
    }
  }
  return null;
}
const argmax = (p1: number, px: number, p2: number): "1" | "X" | "2" => (p1 >= px && p1 >= p2 ? "1" : p2 >= px && p2 > p1 ? "2" : px > p1 && px >= p2 ? "X" : "1");

// ---------- Réglages : poids de Gemini face au bookmaker, correction par championnat ----------
type Tuning = { w: number; bias: Record<string, { n: number; d1: number; dx: number; d2: number }> };
async function getTuning(): Promise<Tuning> {
  const { data: st } = await admin.rpc("model_stats", { p_days: 365 });
  const n = Number(st?.market_n ?? 0);
  let w = 0.4; // peu de recul : on s'appuie surtout sur le marché
  if (n >= 30 && st?.brier_g != null && st?.market_brier != null) w = Math.min(0.85, Math.max(0.15, 0.5 + (Number(st.market_brier) - Number(st.brier_g)) * 4));
  const { data: bias } = await admin.rpc("league_bias", { p_min: 12 });
  return { w, bias: bias ?? {} };
}
function finalize(g: number[], mk: { p1: number; px: number; p2: number } | null, league: string | null, t: Tuning) {
  let v = g.slice();
  const b = t.bias[league ?? "Autre"];
  let calib: Record<string, unknown> | null = null;
  if (b) { // correction prudente : écart observé, atténué par la taille de l'échantillon, plafonné à 8 points
    const k = b.n / (b.n + 30), c = (d: number) => Math.max(-0.08, Math.min(0.08, d * k));
    v = [v[0] + c(b.d1), v[1] + c(b.dx), v[2] + c(b.d2)].map((x) => Math.max(x, 0.03));
    calib = { n: b.n, d1: Math.round(c(b.d1) * 1000) / 1000, dx: Math.round(c(b.dx) * 1000) / 1000, d2: Math.round(c(b.d2) * 1000) / 1000 };
  }
  let s = v[0] + v[1] + v[2]; v = v.map((x) => x / s);
  if (mk) v = [t.w * v[0] + (1 - t.w) * mk.p1, t.w * v[1] + (1 - t.w) * mk.px, t.w * v[2] + (1 - t.w) * mk.p2];
  v = v.map((x) => Math.max(x, 0.03)); s = v[0] + v[1] + v[2];
  return { p: v.map((x) => Math.round((x / s) * 1000) / 1000), calib, w: mk ? t.w : 1 };
}

// ---------- Bilan fourni à l'IA ----------
async function buildNotes(): Promise<{ id: number | null; text: string; n: number }> {
  const { data: st } = await admin.rpc("model_stats", { p_days: 365 });
  const n = Number(st?.settled ?? 0);
  const last = (await admin.from("model_notes").select("id, n_settled, text").order("id", { ascending: false }).limit(1)).data?.[0];
  const lines: string[] = [];
  if (n < 8) {
    lines.push(`Seulement ${n} pronos réglés pour l'instant : pas assez pour tirer des conclusions. Reste prudent : évite les probabilités extrêmes (au-delà de 75 %) et garde 20 à 30 % pour le nul quand le match est serré.`);
  } else {
    const acc = Number(st.accuracy), mk = st.market_accuracy == null ? null : Number(st.market_accuracy);
    lines.push(`Sur ${n} matchs réglés, ton pronostic principal est juste dans ${pct(acc)} % des cas${mk != null ? ` (le favori du bookmaker : ${pct(mk)} % sur ${st.market_n} matchs)` : ""}.`);
    if (st.brier_g != null && st.market_brier != null) {
      const better = Number(st.brier_g) < Number(st.market_brier);
      lines.push(`Score de Brier (plus bas = mieux) : toi (avis brut) ${Number(st.brier_g).toFixed(3)}, bookmaker ${Number(st.market_brier).toFixed(3)} : ${better ? "tes probabilités sont mieux calibrées que celles du bookmaker." : "tes probabilités sont moins bonnes que celles du bookmaker : sois plus prudent et plus nuancé."}`);
    }
    const gap = Number(st.avg_conf) - acc;
    if (gap > 0.06) lines.push(`Tu es trop confiant : tu annonces ${pct(Number(st.avg_conf))} % en moyenne pour ton pronostic principal, il passe ${pct(acc)} %. Baisse tes probabilités d'environ ${pct(gap)} points.`);
    else if (gap < -0.06) lines.push(`Tu es trop prudent : tu annonces ${pct(Number(st.avg_conf))} % en moyenne, il passe ${pct(acc)} %. Tu peux oser des probabilités plus marquées quand les données sont nettes.`);
    const d = st.draws, actualDraw = d.actual / n, predDraw = d.predicted / n;
    if (actualDraw - predDraw > 0.08) lines.push(`Les nuls sont sous-estimés : ${d.actual} nuls sur ${n} matchs (${pct(actualDraw)} %), tu n'en as choisi que ${d.predicted}. Donne plus de poids au nul dans les matchs équilibrés.`);
    for (const b of (st.calibration ?? []).filter((x: any) => x.n >= 5)) {
      lines.push(`Quand tu annonces ${b.bucket}-${b.bucket + 10 > 79 ? 100 : b.bucket + 10} % pour ton pronostic, il passe ${pct(Number(b.actual))} % (${b.n} matchs).`);
    }
    for (const l of (st.by_league ?? []).filter((x: any) => x.n >= 6 && Number(x.acc) < 0.35)) lines.push(`Résultats faibles en ${l.key} (${pct(Number(l.acc))} % sur ${l.n} matchs) : prudence.`);
    const p1 = (st.by_pick ?? []).find((x: any) => x.key === "1");
    if (p1 && p1.n / n - p1.actual / n > 0.12) lines.push(`Tu choisis trop souvent l'équipe à domicile (${pct(p1.n / n)} % de tes pronos contre ${pct(p1.actual / n)} % de victoires réelles).`);
  }
  const { data: errs } = await admin.from("model_predictions").select("home, away, pick, p1, px, p2, ft_home, ft_away, lesson").eq("correct", false).not("lesson", "is", null).order("settled_at", { ascending: false }).limit(5);
  if (errs?.length) {
    lines.push("Dernières erreurs et leçons :");
    for (const e of errs) lines.push(`- ${e.home}–${e.away} : prono ${e.pick} (${pct(Math.max(e.p1, e.px, e.p2))} %), score ${e.ft_home}-${e.ft_away}. ${e.lesson}`);
  }
  const text = lines.join("\n");
  if (last && last.n_settled === n && last.text === text) return { id: last.id, text, n };
  const { data: row } = await admin.from("model_notes").insert({ n_settled: n, text, stats: st }).select("id").single();
  return { id: row?.id ?? last?.id ?? null, text, n };
}

// ---------- Leçons sur les erreurs ----------
const LESSON_SYSTEM = `Tu relis des pronostics de football qui se sont révélés faux. Pour chacun, écris UNE phrase en français (25 mots maximum) sur ce que l'analyste doit retenir pour mieux calibrer ses prochains pronostics : biais (domicile, nul sous-estimé, trop de confiance, forme surévaluée…).
Règles : n'invente aucun fait sur le match (blessure, entraîneur, incident) ; tire seulement des enseignements de la comparaison entre l'analyse écrite, les probabilités annoncées et le score réel.`;
const LESSON_SCHEMA = { type: "object", properties: { lessons: { type: "array", items: { type: "object", properties: { event_id: { type: "string" }, lesson: { type: "string" } }, required: ["event_id", "lesson"] } } }, required: ["lessons"] };

async function writeLessons(): Promise<number> {
  if (!hasGeminiKey()) return 0;
  const { data: rows } = await admin.from("model_predictions").select("event_id, home, away, league, pick, p1, px, p2, analysis, ft_home, ft_away, outcome")
    .eq("correct", false).is("lesson", null).order("settled_at", { ascending: false }).limit(6);
  if (!rows?.length) return 0;
  const user = rows.map((r: any) => `# ${r.event_id}\n${r.home} – ${r.away} (${r.league ?? "?"})\nProbabilités annoncées : domicile ${pct(r.p1)} %, nul ${pct(r.px)} %, extérieur ${pct(r.p2)} %. Pronostic : ${r.pick}.\nAnalyse : ${r.analysis?.summary ?? ""} ${(r.analysis?.reasons ?? []).join(" ; ")}\nRésultat réel : ${r.ft_home}-${r.ft_away} (issue ${r.outcome}).`).join("\n\n");
  try {
    const r = await callGeminiJson({ system: LESSON_SYSTEM, user, schema: LESSON_SCHEMA, maxTokens: 1500 });
    const out = JSON.parse(r.text.slice(r.text.indexOf("{"), r.text.lastIndexOf("}") + 1));
    let n = 0;
    for (const l of out.lessons ?? []) {
      const text = String(l.lesson ?? "").trim().slice(0, 300);
      if (!text || !rows.some((x: any) => x.event_id === l.event_id)) continue;
      await admin.from("model_predictions").update({ lesson: text }).eq("event_id", l.event_id);
      n++;
    }
    return n;
  } catch { return 0; }
}

// ---------- Pronostics ----------
const SYSTEM = `Tu es un analyste football rigoureux. Pour chaque match, tu donnes des PROBABILITÉS calibrées (entiers en %, total = 100) pour : victoire à domicile (p1), match nul (px), victoire à l'extérieur (p2).
Règles :
- N'utilise aucune cote de bookmaker. Appuie-toi sur les données fournies (forme, classement, derniers résultats connus, calendrier) puis sur ta connaissance générale du niveau des clubs.
- Repères : dans les grands championnats, environ 45 % de victoires à domicile, 26 % de nuls, 29 % de victoires à l'extérieur. Pars de ce repère et écarte-t'en seulement si les données le justifient.
- Un match équilibré doit avoir un nul autour de 26 à 32 %. Évite les probabilités au-delà de 75 % sauf écart de niveau énorme.
- N'invente rien : pas de blessé, d'entraîneur ou de transfert cité de mémoire. Si tu connais mal une équipe ou une compétition, dis-le et reste proche du repère.
- Tiens compte du bilan de tes pronos précédents fourni ci-dessous : corrige tes biais.
- summary : 2 ou 3 phrases directes sur le rapport de forces. reasons : 2 à 4 raisons courtes, chiffrées quand c'est possible. caution : le principal risque, en une phrase.`;
const SCHEMA = {
  type: "object",
  properties: {
    predictions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          event_id: { type: "string" },
          p1: { type: "integer", description: "% victoire à domicile" },
          px: { type: "integer", description: "% match nul" },
          p2: { type: "integer", description: "% victoire à l'extérieur" },
          summary: { type: "string" },
          reasons: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
          caution: { type: "string" },
        },
        required: ["event_id", "p1", "px", "p2", "summary", "reasons", "caution"],
      },
    },
  },
  required: ["predictions"],
};

async function predictBatch(batch: Ev[], notes: { id: number | null; text: string }, results: any[], tuning: Tuning): Promise<number> {
  const facts = batch.map((m) => {
    const rs = results.filter((r) => [m.home_team, m.away_team].some((t) => r.home_team === t || r.away_team === t)).slice(0, 6);
    return [
      `# ${m.id}`,
      `Match : ${m.home_team} (domicile) – ${m.away_team} (extérieur), ${m.league ?? "compétition inconnue"}${m.country ? ` (${m.country})` : ""}, ${day(m.commence_time)}.`,
      `Forme ${m.home_team} : ${formFr(m.home_form)}${m.home_rank ? `, ${m.home_rank}e` : ""}. Forme ${m.away_team} : ${formFr(m.away_form)}${m.away_rank ? `, ${m.away_rank}e` : ""}.`,
      rs.length ? `Derniers résultats connus : ${rs.map((r) => `${r.home_team} ${r.ft_home}-${r.ft_away} ${r.away_team}`).join(" ; ")}.` : "Derniers résultats détaillés : non disponibles.",
    ].join("\n");
  }).join("\n\n");
  const user = `Bilan de tes pronos précédents :\n${notes.text}\n\nPronostique ces ${batch.length} matchs (reprends l'identifiant de chaque match dans event_id) :\n\n${facts}`;
  const r = await callGeminiJson({ system: SYSTEM, user, schema: SCHEMA, maxTokens: 4500 });
  const out = JSON.parse(r.text.slice(r.text.indexOf("{"), r.text.lastIndexOf("}") + 1));
  const rows: any[] = [];
  for (const p of out.predictions ?? []) {
    const m = batch.find((b) => b.id === p.event_id);
    if (!m || rows.some((x) => x.event_id === m.id)) continue;
    let v = [Number(p.p1), Number(p.px), Number(p.p2)];
    if (v.some((x) => !Number.isFinite(x) || x < 0)) continue;
    v = v.map((x) => Math.max(x, 3));       // jamais moins de 3 % : un score de Brier ne doit pas exploser sur une surprise
    const s = v[0] + v[1] + v[2];
    const g = v.map((x) => Math.round((x / s) * 1000) / 1000);
    const mk = marketOf(m.odds);
    const fin = finalize(g, mk, m.league, tuning);
    const [p1, px, p2] = fin.p;
    const top = Math.max(p1, px, p2);
    rows.push({
      event_id: m.id, league: m.league, country: m.country, kickoff: m.commence_time, home: m.home_team, away: m.away_team,
      g1: g[0], gx: g[1], g2: g[2], calib: { w: fin.w, league: fin.calib }, p1, px, p2, pick: argmax(p1, px, p2), confidence: top >= 0.55 ? "forte" : top >= 0.42 ? "moyenne" : "faible",
      analysis: { summary: String(p.summary ?? "").slice(0, 700), reasons: (p.reasons ?? []).map((x: unknown) => String(x).slice(0, 220)).slice(0, 4), caution: String(p.caution ?? "").slice(0, 300) },
      market: mk, market_pick: mk ? argmax(mk.p1, mk.px, mk.p2) : null, model: r.model, notes_id: notes.id,
    });
  }
  if (!rows.length) return 0;
  const { error } = await admin.from("model_predictions").upsert(rows, { onConflict: "event_id", ignoreDuplicates: true });
  if (error) throw error;
  return rows.length;
}

async function run() {
  const report: Record<string, unknown> = {};
  const { data: settled } = await admin.rpc("settle_predictions");
  report.settled = settled ?? 0;
  if (!hasGeminiKey()) return { ...report, skipped: "clé Gemini absente" };

  report.lessons = await writeLessons();
  const notes = await buildNotes();
  report.notes = { id: notes.id, settled: notes.n };

  const now = Date.now();
  const { data: evs } = await admin.from("odds_events")
    .select("id, league, country, commence_time, home_team, away_team, odds, home_form, away_form, home_rank, away_rank")
    .gt("commence_time", new Date(now + 20 * 60000).toISOString())
    .lt("commence_time", new Date(now + HORIZON_H * 3600000).toISOString())
    .order("commence_time").limit(120);
  const list = (evs ?? []) as Ev[];
  const { data: have } = list.length ? await admin.from("model_predictions").select("event_id").in("event_id", list.map((e) => e.id)) : { data: [] };
  const done = new Set((have ?? []).map((h: any) => h.event_id));
  const todo = list.filter((e) => !done.has(e.id)).slice(0, MAX_NEW);
  report.candidates = list.length - done.size;
  if (!todo.length) return { ...report, created: 0 };

  const names = [...new Set(todo.flatMap((m) => [m.home_team, m.away_team]))].map((n) => `"${n.replace(/"/g, "")}"`).join(",");
  const { data: results } = await admin.from("match_results").select("home_team, away_team, ft_home, ft_away, kickoff")
    .or(`home_team.in.(${names}),away_team.in.(${names})`).order("kickoff", { ascending: false }).limit(150);
  const tuning = await getTuning();
  report.weight = tuning.w;
  const batches: Ev[][] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  const settledAll = await Promise.allSettled(batches.map((b) => predictBatch(b, notes, results ?? [], tuning)));
  report.created = settledAll.reduce((s, r) => s + (r.status === "fulfilled" ? r.value : 0), 0);
  const failed = settledAll.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  if (failed.length) report.errors = failed.map((f) => errorMessage(f.reason).slice(0, 160));
  return report;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const secret = req.headers.get("x-cron-secret");
  let source = "cron";
  if (secret) {
    const { data: expected } = await admin.rpc("server_get_config", { p_key: "cron_secret" });
    if (!expected || secret !== expected) return json({ error: "Accès refusé" }, 401);
  } else {
    // Actualisation manuelle par un membre connecté, au plus une fois toutes les 5 minutes
    const user = await requireUser(req);
    if (!user) return json({ error: "Accès refusé" }, 401);
    source = "manuel";
    const { data: last } = await admin.from("model_runs").select("at").order("id", { ascending: false }).limit(1);
    if (last?.[0] && Date.now() - Date.parse(last[0].at) < 5 * 60000) return json({ throttled: true, created: 0 });
  }
  await admin.from("model_runs").insert({ source });
  try {
    return json(await run());
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
