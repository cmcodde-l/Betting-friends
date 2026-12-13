// Tests de la lecture des cotes Winamax / Betclic (sur des extraits réels des pages)
import { build } from "esbuild";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const out = await build({ entryPoints: [join(here, "../supabase/functions/_shared/bookies.ts")], bundle: true, format: "esm", platform: "node", write: false });
const file = join(mkdtempSync(join(tmpdir(), "bk-")), "bookies.mjs");
writeFileSync(file, out.outputFiles[0].text);
const b = await import(file);
const fx = (n) => JSON.parse(readFileSync(join(here, "fixtures", n), "utf8"));
let n = 0;
const eq = (a, e, m) => { assert.deepEqual(a, e, m); n++; };

// Extraction depuis le HTML
const wHtml = `<script>var PRELOADED_STATE = ${JSON.stringify(fx("winamax-listing.json"))};\n   var BETTING_CONFIGURATION = {};</script>`;
eq(Object.keys(b.extractWinamaxState(wHtml).matches).length, 3, "état Winamax extrait");
const bHtml = `<script id="ng-state" type="application/json">${JSON.stringify(fx("betclic-listing.json"))}</script>`;
eq(Object.keys(b.extractBetclicState(bHtml)).length, 2, "état Betclic extrait");
eq(b.extractWinamaxState("<html>rien</html>"), null, "page Winamax sans état");

// Winamax : liste
const wl = b.winamaxListing(fx("winamax-listing.json"), [4]);
eq(wl.length, 1, "seuls les matchs à venir de Ligue 1");
eq(wl[0].home + " - " + wl[0].away, "Lyon - Marseille", "équipes Winamax");
eq(wl[0].odds.h2h, { home: 2.15, draw: 3.45, away: 3.05 }, "1N2 Winamax");
eq(wl[0].sr, "72036356", "identifiant Sportradar Winamax");
eq(wl[0].kickoff, new Date(1797191100 * 1000).toISOString(), "coup d'envoi Winamax");

// Winamax : page du match
const wm = b.winamaxMatchMarkets(fx("winamax-match.json"), "72036364");
eq(wm.h2h, { home: 2.5, draw: 3.55, away: 2.45 }, "1N2 page match Winamax");
eq(wm.double_chance, { "1X": 1.41, "12": 1.23, X2: 1.39 }, "double chance Winamax");
eq(wm.btts, { yes: 1.48, no: 2 }, "les deux marquent Winamax");
eq(wm.totals, [{ point: 2.5, over: 1.58, under: 1.9 }, { point: 3.5, over: 2.35, under: 1.35 }], "plus/moins Winamax (lignes en ,5)");

// Betclic : liste
const bl = b.betclicListing(fx("betclic-listing.json"));
eq(bl.length, 2, "matchs en direct exclus");
eq(bl[0].odds.h2h, { home: 2.25, draw: 3.45, away: 3.08 }, "1N2 Betclic");
eq(bl[0].sr, "72036356", "identifiant Sportradar Betclic = Winamax");
eq(bl[1].kickoff, "2027-01-02T16:00:00.000Z", "date Betclic à 7 décimales");

// Betclic : page du match
const bm = b.betclicMatchMarkets(fx("betclic-match.json"));
eq(bm.h2h, { home: 2.47, draw: 3.32, away: 2.32 }, "1N2 page match Betclic (sans le marché « extra gains »)");
eq(bm.double_chance, { "1X": 1.43, "12": 1.22, X2: 1.41 }, "double chance Betclic");
eq(bm.btts, { yes: 1.49, no: 2.05 }, "les deux marquent Betclic");
eq(bm.totals, [{ point: 1.5, over: 1.16, under: 3.38 }, { point: 2.5, over: 1.56, under: 1.92 }], "plus/moins Betclic");

console.log(`✔ ${n} tests cotes Winamax/Betclic passés`);
