// Tests du règlement automatique des paris et du rapprochement des équipes.
// Lancer : npm run test:functions
import { build } from "esbuild";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stub = {
  name: "stub-http",
  setup(b) {
    b.onResolve({ filter: /http\.ts$/ }, () => ({ path: "http-stub", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const admin = {};", loader: "js" }));
  },
};

const out = await build({
  stdin: {
    contents: `export * from "./evaluate.ts"; export { normalizeTeam, rankFixtures, splitEventLabel, parisDayRange } from "./football.ts";`,
    resolveDir: new URL("../supabase/functions/_shared/", import.meta.url).pathname,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [stub],
});
const dir = mkdtempSync(join(tmpdir(), "eval-"));
const file = join(dir, "bundle.mjs");
writeFileSync(file, out.outputFiles[0].text);
globalThis.Deno = { env: { get: () => undefined } };
const m = await import(file);

const fx = (status, h, a, ft = null) => ({ status, home_goals: h, away_goals: a, ft_home: ft?.[0] ?? null, ft_away: ft?.[1] ?? null });
const sel = (market, pick, line = null) => ({ market, pick, line, status: "pending" });
let n = 0;
const eq = (actual, expected, msg) => { assert.deepEqual(actual, expected, msg); n++; };

// 1X2
eq(m.evaluate(sel("1x2", "1"), fx("NS", null, null)).status, "pending", "pas commencé");
eq(m.evaluate(sel("1x2", "1"), fx("1H", 1, 0)).live_state, "winning", "1 mène");
eq(m.evaluate(sel("1x2", "1"), fx("2H", 0, 1)).live_state, "losing", "1 mené");
eq(m.evaluate(sel("1x2", "1"), fx("FT", 2, 1, [2, 1])).status, "won", "1 gagne");
eq(m.evaluate(sel("1x2", "X"), fx("FT", 1, 1, [1, 1])).status, "won", "nul");
eq(m.evaluate(sel("1x2", "2"), fx("FT", 2, 1, [2, 1])).status, "lost", "2 perd");
// Prolongations : on règle sur le score à 90 minutes
eq(m.evaluate(sel("1x2", "X"), fx("AET", 2, 1, [1, 1])).status, "won", "nul à 90 min");
// Double chance / remboursé si nul
eq(m.evaluate(sel("double_chance", "1X"), fx("FT", 0, 0, [0, 0])).status, "won", "1X sur nul");
eq(m.evaluate(sel("double_chance", "X2"), fx("FT", 1, 0, [1, 0])).status, "lost", "X2 sur victoire domicile");
eq(m.evaluate(sel("draw_no_bet", "1"), fx("FT", 1, 1, [1, 1])).status, "void", "DNB remboursé");
// Plus / moins
eq(m.evaluate(sel("over_under", "over", 2.5), fx("2H", 2, 1)).status, "won", "+2,5 validé en direct");
eq(m.evaluate(sel("over_under", "over", 2.5), fx("2H", 1, 1)).note, "plus qu'un but", "+2,5 il manque un but");
eq(m.evaluate(sel("over_under", "over", 2.5), fx("1H", 0, 0)).note, "encore 3 buts", "+2,5 il manque 3 buts");
eq(m.evaluate(sel("over_under", "under", 2.5), fx("2H", 2, 1)).status, "lost", "-2,5 perdu en direct");
eq(m.evaluate(sel("over_under", "under", 2.5), fx("FT", 1, 1, [1, 1])).status, "won", "-2,5 gagné");
eq(m.evaluate(sel("over_under", "over", 2), fx("FT", 1, 1, [1, 1])).status, "void", "ligne entière : remboursé");
// Les deux marquent
eq(m.evaluate(sel("btts", "yes"), fx("1H", 1, 1)).status, "won", "BTTS oui validé en direct");
eq(m.evaluate(sel("btts", "no"), fx("FT", 2, 0, [2, 0])).status, "won", "BTTS non gagné");
eq(m.evaluate(sel("btts", "no"), fx("2H", 1, 1)).status, "lost", "BTTS non perdu en direct");
// Score exact
eq(m.evaluate(sel("correct_score", "2-1"), fx("FT", 2, 1, [2, 1])).status, "won", "score exact");
eq(m.evaluate(sel("correct_score", "1-0"), fx("2H", 2, 0)).status, "lost", "score exact dépassé");
// Match annulé, marché non suivi
eq(m.evaluate(sel("1x2", "1"), fx("CANC", null, null)).status, "void", "match annulé");
eq(m.evaluate(sel("other", null), fx("FT", 3, 0, [3, 0])).status, "pending", "buteur : manuel");

// Tickets
eq(m.ticketOutcome("combine", [{ status: "won", odds: 2 }, { status: "lost", odds: 1.5 }], 3).status, "lost", "combiné perdu");
eq(m.ticketOutcome("combine", [{ status: "won", odds: 2 }, { status: "pending", odds: 1.5 }], 3).status, "pending", "combiné en cours");
eq(m.ticketOutcome("combine", [{ status: "won", odds: 2 }, { status: "void", odds: 1.5 }], 3), { status: "won", odds: 2 }, "sélection remboursée retirée de la cote");
eq(m.ticketOutcome("combine", [{ status: "won", odds: 2 }, { status: "won", odds: 1.5 }], 3.1), { status: "won", odds: 3.1 }, "cote affichée conservée");
eq(m.ticketOutcome("systeme", [{ status: "won", odds: 2 }], 2).status, "pending", "système : manuel");

// Rapprochement des équipes
eq(m.normalizeTeam("Paris Saint-Germain"), "paris saint germain", "PSG normalisé");
eq(m.normalizeTeam("PSG"), "paris saint germain", "alias PSG");
eq(m.normalizeTeam("Olympique de Marseille"), "marseille", "OM normalisé");
eq(m.splitEventLabel("Lens - Lille"), ["Lens", "Lille"], "découpage du libellé");
const day = [
  { id: 1, home_name: "Paris Saint Germain", away_name: "Marseille" },
  { id: 2, home_name: "Lens", away_name: "Lille" },
  { id: 3, home_name: "Manchester City", away_name: "Manchester United" },
  { id: 4, home_name: "Bayern München", away_name: "Borussia Dortmund" },
];
eq(m.rankFixtures("PSG", "OM", day)[0].fixture.id, 1, "PSG - OM trouvé");
eq(m.rankFixtures("RC Lens", "LOSC Lille", day)[0].fixture.id, 2, "Lens - Lille trouvé");
eq(m.rankFixtures("Man City", "Man Utd", day)[0].fixture.id, 3, "derby de Manchester trouvé");
eq(m.rankFixtures("Bayern Munich", "Dortmund", day)[0].fixture.id, 4, "Klassiker trouvé");
eq(m.rankFixtures("Real Madrid", "Getafe", day).length, 0, "aucun faux positif");

// Journée à Paris (heure d'hiver)
eq(m.parisDayRange("2026-12-13"), ["2026-12-12T23:00:00.000Z", "2026-12-13T23:00:00.000Z"], "journée d'hiver");
eq(m.parisDayRange("2026-07-01"), ["2026-06-30T22:00:00.000Z", "2026-07-01T22:00:00.000Z"], "journée d'été");

console.log(`✔ ${n} tests passés`);
