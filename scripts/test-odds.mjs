import { build } from "esbuild";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Extrait parseBook/dcKey du fichier pour les tester
const src = (await import("node:fs")).readFileSync(new URL("../supabase/functions/odds/index.ts", import.meta.url), "utf8");
const start = src.indexOf("// Issue de « double chance »"); const end = src.indexOf("function booksOf");
const code = src.slice(start, end) + "\nexport { dcKey, parseBook };";
const out = await build({ stdin: { contents: code, loader: "ts" }, format: "esm", write: false });
writeFileSync(join(tmpdir(), "odds-part.mjs"), out.outputFiles[0].text);
const { dcKey, parseBook } = await import(join(tmpdir(), "odds-part.mjs"));
assert.equal(dcKey("Lens/Draw", "Lens", "Lille"), "1X");
assert.equal(dcKey("Draw/Lille", "Lens", "Lille"), "X2");
assert.equal(dcKey("Lens/Lille", "Lens", "Lille"), "12");
assert.equal(dcKey("Home/Draw", "Lens", "Lille"), "1X");
const b = parseBook({ last_update: "x", markets: [
  { key: "h2h", outcomes: [{ name: "Lens", price: 1.95 }, { name: "Draw", price: 3.4 }, { name: "Lille", price: 3.9 }] },
  { key: "totals", outcomes: [{ name: "Over", price: 1.8, point: 2.5 }, { name: "Under", price: 2.0, point: 2.5 }] },
  { key: "btts", outcomes: [{ name: "Yes", price: 1.7 }, { name: "No", price: 2.05 }] },
] }, "Lens", "Lille");
assert.deepEqual(b.h2h, { home: 1.95, draw: 3.4, away: 3.9 });
assert.deepEqual(b.totals, [{ point: 2.5, over: 1.8, under: 2.0 }]);
assert.deepEqual(b.btts, { yes: 1.7, no: 2.05 });
console.log("odds parsing OK");
