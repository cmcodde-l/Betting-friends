// Tests de la fiche match : lecture de la réponse de l'IA et requêtes Gemini
import { build } from "esbuild";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const shared = join(here, "../supabase/functions/_shared");
const out = await build({
  stdin: { contents: `export * from "./brief.ts"; export { geminiBodies, geminiText } from "./gemini.ts";`, resolveDir: shared, loader: "ts" },
  bundle: true, format: "esm", platform: "node", write: false,
});
const file = join(mkdtempSync(join(tmpdir(), "br-")), "brief.mjs");
writeFileSync(file, out.outputFiles[0].text);
const b = await import(file);
let n = 0;
const eq = (a, e, m) => { assert.deepEqual(a, e, m); n++; };

const good = { home: "Un club.", away: "Un autre.", match: "Un duel.", pick: "1", confidence: "forte", reasons: ["a", "b"], caution: "Rotation possible." };
eq(b.parseBrief(JSON.stringify(good)), good, "JSON propre");
eq(b.parseBrief("```json\n" + JSON.stringify(good) + "\n```"), good, "JSON entouré de ```");
eq(b.parseBrief("Voici la fiche : " + JSON.stringify(good) + " Bonne chance !")?.pick, "1", "texte autour du JSON");
eq(b.parseBrief(JSON.stringify({ ...good, pick: "N" }))?.pick, "X", "« N » devient X");
eq(b.parseBrief(JSON.stringify({ ...good, pick: "x" }))?.pick, "X", "x minuscule");
eq(b.parseBrief(JSON.stringify({ ...good, confidence: "énorme" }))?.confidence, "moyenne", "confiance inconnue");
eq(b.parseBrief(JSON.stringify({ ...good, pick: "3" })), null, "choix invalide");
eq(b.parseBrief(JSON.stringify({ ...good, reasons: [] })), null, "sans raisons");
eq(b.parseBrief(JSON.stringify({ ...good, reasons: ["1", "2", "3", "4", "5", "6"] })).reasons.length, 5, "5 raisons maximum");
eq(b.parseBrief("pas du json"), null, "texte brut");
eq(b.parseBrief("{ cassé"), null, "JSON cassé");
eq(b.parseBrief(JSON.stringify({ ...good, match: "x".repeat(5000) })).match.length, 800, "texte coupé");

const bodies = b.geminiBodies({ system: "S", user: "U", schema: b.BRIEF_SCHEMA, maxTokens: 100 });
eq(bodies.length, 4, "quatre écritures de la requête");
eq(bodies[0].generationConfig.thinkingConfig.thinkingLevel, "minimal", "réflexion minimale (1re écriture)");
eq(bodies[1].generationConfig.thinkingConfig, undefined, "2e écriture sans réglage de réflexion");
eq(bodies[0].generationConfig.responseJsonSchema.required.includes("pick"), true, "schéma dans la 1re écriture");
eq(bodies[2].generationConfig.responseFormat.text.mimeType, "application/json", "schéma dans la 3e écriture");
eq(bodies[3].generationConfig.responseJsonSchema, undefined, "4e écriture sans schéma");
eq(bodies[3].contents[0].parts[0].text.includes("JSON"), true, "4e écriture : JSON demandé dans le prompt");
eq(bodies[0].systemInstruction.parts[0].text, "S", "consigne système");
eq(b.geminiText({ candidates: [{ content: { parts: [{ text: "pensée", thought: true }, { text: "{\"a\":1}" }] } }] }), "{\"a\":1}", "les pensées sont ignorées");
eq(b.geminiText({}), "", "réponse vide");

console.log(`${n} tests de la fiche match réussis`);
