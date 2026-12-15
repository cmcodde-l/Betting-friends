// Tests des stats, du face-à-face et des absents (formes de réponses de la source simulées)
import { build } from "esbuild";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const shared = join(new URL(".", import.meta.url).pathname, "../supabase/functions/_shared");
const out = await build({ stdin: { contents: `export * from "./context.ts";`, resolveDir: shared, loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false });
const file = join(mkdtempSync(join(tmpdir(), "cx-")), "context.mjs");
writeFileSync(file, out.outputFiles[0].text);
const c = await import(file);
let n = 0;
const eq = (a, e, m) => { assert.deepEqual(a, e, m); n++; };

// Noms
eq(c.sameTeam("Ajax Amsterdam", "Ajax"), true, "Ajax ⊂ Ajax Amsterdam");
eq(c.sameTeam("GO Ahead Eagles", "Go Ahead Eagles"), true, "casse");
eq(c.sameTeam("Paris Saint Germain", "Paris Saint-Germain"), true, "tirets");
eq(c.sameTeam("Brisbane Roar FC", "Brisbane Roar"), true, "FC ignoré");
eq(c.sameTeam("Manchester City", "Manchester United"), false, "deux Manchester");
eq(c.sameTeam("Real Madrid", "Real Sociedad"), false, "deux Real");
eq(c.sameTeam("Inter", "Inter Milan"), true, "Inter");
eq(c.sameTeam("Atlético Madrid", "Atletico Madrid"), true, "accents");

// Recherche du match
const day = c.slimFixtures([
  { fixture: { id: 1, date: "2026-12-15T20:00:00+00:00" }, teams: { home: { id: 10, name: "Paris Saint Germain" }, away: { id: 20, name: "Lens" } }, league: { id: 61, season: 2026, name: "Ligue 1" } },
  { fixture: { id: 2, date: "2026-12-15T20:00:00+00:00" }, teams: { home: { id: 30, name: "Lille" }, away: { id: 40, name: "Nice" } }, league: { id: 61, season: 2026, name: "Ligue 1" } },
  { fixture: { id: 3, date: "2026-12-15T09:00:00+00:00" }, teams: { home: { id: 10, name: "Paris Saint Germain" }, away: { id: 20, name: "Lens" } }, league: { id: 99, season: 2026, name: "Autre" } },
]);
eq(c.findFixture(day, "Paris Saint-Germain", "RC Lens", "2026-12-15T20:00:00Z")?.id, 1, "match trouvé");
eq(c.findFixture(day, "Lille", "Marseille", "2026-12-15T20:00:00Z"), null, "équipe inconnue");
eq(c.findFixture(day, "Lille", "Nice", "2026-12-16T20:00:00Z"), null, "mauvaise heure");

// Stats d'équipe
const stats = { response: { form: "WDLLWWDWL", fixtures: { played: { home: 8, away: 7, total: 15 }, wins: { total: 9 }, draws: { total: 3 }, loses: { total: 3 } },
  goals: { for: { average: { home: "2.1", away: "1.4", total: "1.8" } }, against: { average: { home: "0.8", away: "1.2", total: "1.0" } } },
  clean_sheet: { home: 4, away: 2, total: 6 }, failed_to_score: { home: 1, away: 3, total: 4 },
  lineups: [{ formation: "4-3-3", played: 4 }, { formation: "4-2-3-1", played: 11 }] } };
const th = c.parseTeamStats(stats, "home");
eq([th.form, th.gf, th.venue_gf, th.venue_ga, th.clean_sheets_pct, th.failed_to_score_pct, th.formation, th.wins], ["LWWDWL", 1.8, 2.1, 0.8, 50, 13, "4-2-3-1", 9], "stats domicile");
eq(c.parseTeamStats(stats, "away").clean_sheets_pct, 29, "stats extérieur");
eq(c.parseTeamStats({ response: [] }, "home"), null, "réponse vide");

// Face-à-face (vu depuis l'équipe à domicile, id 10)
const h2h = c.parseH2H([
  { fixture: { date: "2026-03-01T20:00:00Z" }, teams: { home: { id: 10, name: "PSG" }, away: { id: 20, name: "Lens" } }, goals: { home: 2, away: 0 } },
  { fixture: { date: "2025-10-01T20:00:00Z" }, teams: { home: { id: 20, name: "Lens" }, away: { id: 10, name: "PSG" } }, goals: { home: 1, away: 1 } },
  { fixture: { date: "2025-02-01T20:00:00Z" }, teams: { home: { id: 20, name: "Lens" }, away: { id: 10, name: "PSG" } }, goals: { home: 2, away: 1 } },
], 10);
eq([h2h.n, h2h.home_wins, h2h.draws, h2h.away_wins, h2h.avg_goals, h2h.last[0].score], [3, 1, 1, 1, 2.3, "2-0"], "face-à-face");
eq(c.parseH2H([], 10), null, "pas d'historique");

// Absents
const inj = c.parseInjuries([
  { player: { id: 5, name: "A. Joueur", type: "Missing Fixture", reason: "Knee Injury" }, team: { id: 10 } },
  { player: { id: 6, name: "B. Joueur", type: "Questionable", reason: "Hamstring Injury" }, team: { id: 10 } },
  { player: { id: 7, name: "C. Joueur", type: "Missing Fixture", reason: "Red Card" }, team: { id: 20 } },
  { player: { id: 5, name: "A. Joueur", type: "Missing Fixture", reason: "Knee Injury" }, team: { id: 10 } },
]);
eq(inj.map((x) => [x.name, x.status, x.reason]), [["A. Joueur", "Blessé", "genou"], ["B. Joueur", "Incertain", "ischio-jambiers"], ["C. Joueur", "Suspendu", "carton rouge"]], "absents (doublons retirés)");
const pl = (starts, apps, pos = "Defender") => [{ player: { id: 5 }, statistics: [{ team: { id: 10 }, league: { id: 61 }, games: { appearences: apps, lineups: starts, position: pos } }, { team: { id: 10 }, league: { id: 2 }, games: { appearences: 3, lineups: 3, position: pos } }] }];
eq(c.playerRole(pl(13, 14), 10, 61, 15), { position: "Défenseur", starts: 13, apps: 14, role: "titulaire" }, "titulaire");
eq(c.playerRole(pl(5, 10, "Attacker"), 10, 61, 15).role, "rotation", "rotation");
eq(c.playerRole(pl(1, 6, "Goalkeeper"), 10, 61, 15), { position: "Gardien", starts: 1, apps: 6, role: "peu utilisé" }, "peu utilisé");
eq(c.playerRole([], 10, 61, 15).role, null, "joueur inconnu");

// Texte donné à l'IA
const ctx = { fixture_id: 1, source: "api-football", at: "x", home: th, away: c.parseTeamStats(stats, "away"), h2h, absences: { home: [{ name: "A. Joueur", position: "Défenseur", status: "Blessé", reason: "genou", role: "titulaire", starts: 13, apps: 14 }], away: [] } };
const txt = c.contextFacts(ctx, "PSG", "Lens");
eq([txt.includes("A. Joueur (Défenseur, Blessé – genou, titulaire, 13 titularisations)"), txt.includes("Lens : aucun absent signalé"), txt.includes("Face-à-face (3 derniers)")], [true, true, true], "texte IA");
eq(c.contextFacts({ ...ctx, absences: null }, "PSG", "Lens").includes("Absents : donnée indisponible"), true, "absents inconnus ≠ aucun");
eq(c.contextFacts(null, "PSG", "Lens", "quota du jour atteint").includes("Ne suppose rien"), true, "sans contexte");

// Réponse de Gemini (recherche Google)
const g = c.parseGeminiContext("```json\n" + JSON.stringify({ home: { form: "wdlww", gf: 1.8, ga: 0.9, clean_sheets_pct: 150, formation: "4-3-3" }, away: null, h2h: { n: 3, home_wins: 2, draws: 1, away_wins: 0, avg_goals: 2.7, last: [{ date: "2025-01-31", home: "A", away: "B", score: "2-1" }, { home: "", away: "B", score: "x" }] }, absences: { home: [{ name: "X", position: "defender", status: "blessé", reason: "genou", role: "Titulaire" }, { name: "Y", status: "incertain", role: "rotation" }], away: [] } }) + "\n```");
eq([g.home.form, g.home.gf, g.home.clean_sheets_pct, g.away], ["DLWW".length === 4 ? "WDLWW" : "", 1.8, null, null], "stats Gemini validées (150 % rejeté)");
eq([g.h2h.last.length, g.absences.home[0].role, g.absences.home[0].status, g.absences.away.length], [1, "titulaire", "Blessé", 0], "h2h et absents Gemini");
eq(c.parseGeminiContext('{"home":null,"away":null,"h2h":null,"absences":null}'), null, "rien trouvé = pas de contexte");
eq(c.parseGeminiContext("pas du json"), null, "texte invalide");
eq(c.parseGeminiContext('{"absences":{"home":[],"away":"x"}}'), null, "absents mal formés = indisponibles");

console.log(`${n} tests stats/absents réussis`);
