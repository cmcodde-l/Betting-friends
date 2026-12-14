// Tests de la lecture des cotes 1N2 Winamax / Betclic / Unibet (sur des extraits réels des pages)
import { build } from "esbuild";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const out = await build({
  stdin: { contents: `export * from "./bookies.ts"; export * from "./merge.ts";`, resolveDir: join(here, "../supabase/functions/_shared"), loader: "ts" },
  bundle: true, format: "esm", platform: "node", write: false,
});
const file = join(mkdtempSync(join(tmpdir(), "bk-")), "bookies.mjs");
writeFileSync(file, out.outputFiles[0].text);
const b = await import(file);
const raw = (n) => readFileSync(join(here, "fixtures", n), "utf8");
const fx = (n) => JSON.parse(raw(n));
let n = 0;
const eq = (a, e, m) => { assert.deepEqual(a, e, m); n++; };

// Outils
eq(b.parisToUtc("2026-12-14T21:00:00"), "2026-12-14T20:00:00.000Z", "heure de Paris en hiver");
eq(b.parisToUtc("2027-07-19T13:30:00"), "2027-07-19T11:30:00.000Z", "heure de Paris en été");
eq(b.slugify("Coupes d'Europe"), "coupes-d-europe", "slug avec apostrophe");
eq(b.slugify("Rép. Tchèque"), "rep-tcheque", "slug avec accents et point");
eq(b.plain("  Séville  FC "), "seville fc", "texte sans accents");

// Extraction des états
const wHtml = `<script>var PRELOADED_STATE = ${JSON.stringify(fx("winamax-listing.json"))};\n   var BETTING_CONFIGURATION = {};</script>`;
eq(Object.keys(b.extractWinamaxState(wHtml).matches).length, 7, "état Winamax extrait");
eq(b.extractWinamaxState("<html>rien</html>"), null, "page Winamax sans état");
const bHtml = `<script id="ng-state" type="application/json">${JSON.stringify(fx("betclic-listing.json"))}</script>`;
eq(Object.keys(b.extractBetclicState(bHtml)).length, 2, "état Betclic extrait");
const uHtml = `<script id="serverApp-state" type="application/json">${JSON.stringify(fx("unibet-index.json"))}</script>`;
eq(b.extractUnibetState(uHtml).Ept.prem_c, 898, "état Unibet extrait");

// Winamax : tous les matchs de foot à venir, 1N2 complet uniquement
const wl = b.winamaxListing(fx("winamax-listing.json"));
eq(wl.map((m) => `${m.home} - ${m.away}`).sort(), ["Hull City - Tottenham", "Lyon - Marseille"], "matchs Winamax à venir avec 1N2");
const ly = wl.find((m) => m.home === "Lyon");
eq(ly.h2h, { 1: 2.15, X: 3.45, 2: 3.05 }, "1N2 Winamax");
eq([ly.league, ly.country, ly.sr], ["Ligue 1 McDonald's", "France", "72036356"], "championnat, pays et Sportradar Winamax");
eq(ly.kickoff, new Date(1797191100 * 1000).toISOString(), "coup d'envoi Winamax");
eq([ly.homeForm, ly.awayForm, ly.homeRank, ly.awayRank], ["WWDLW", "LWWWW", 6, 2], "forme et classement Winamax");

// Winamax : matchs en direct et terminés
const st = Object.fromEntries(b.winamaxStates(fx("winamax-listing.json")).map((x) => [x.wid, x]));
eq(Object.keys(st).sort(), ["72036346", "72221482", "73409372", "80000001"], "matchs en direct ou terminés");
eq(st["72221482"], { wid: "72221482", status: "ended", score: "2-1", minute: null, ft_home: 2, ft_away: 1 }, "score final à 90 minutes");
eq([st["80000001"].score, st["80000001"].ft_home, st["80000001"].ft_away], ["3-2", 2, 2], "prolongation ignorée pour le 1N2");
eq([st["73409372"].status, st["73409372"].score, st["73409372"].minute, st["73409372"].ft_home], ["live", "0-0", 18, null], "match en direct");
eq([st["72036346"].status, st["72036346"].ft_home], ["ended", null], "match terminé sans score : non réglé");

// Betclic : compétitions puis matchs
const bc = b.betclicCompetitions(fx("betclic-index.json"));
eq(bc.map((c) => c.id), ["4", "29"], "compétitions de foot Betclic (ni multi, ni autres sports)");
eq(bc[1], { id: "29", name: "Allemagne Bundesliga 2", country: "Allemagne", url: "https://www.betclic.fr/football-s1/x-c29" }, "fiche compétition Betclic");
const bl = b.betclicListing(fx("betclic-listing.json"), { name: "Ligue 1", country: "France" });
eq(bl.length, 2, "matchs Betclic à venir (sans le direct)");
eq(bl[0].h2h, { 1: 2.25, X: 3.45, 2: 3.08 }, "1N2 Betclic");
eq([bl[0].sr, bl[0].league, bl[0].kickoff], ["72036356", "Ligue 1", "2026-12-13T19:45:00.000Z"], "Sportradar, championnat et date Betclic");

// Unibet : compétitions puis matchs
const uc = b.unibetCompetitions(fx("unibet-index.json"));
eq(uc.map((c) => c.id), ["france/ligue-1-mcdonalds", "france/coupe-de-france-fff", "coupes-d-europe/ligue-des-champions", "rep-tcheque/d1-rep-tcheque"], "compétitions de foot Unibet (sans les vides)");
eq(uc[0].url, "https://www.unibet.fr/paris-football/france/ligue-1-mcdonalds", "adresse compétition Unibet");
const ul = b.unibetListing(raw("unibet-listing.html"), "Angleterre");
eq(ul.map((m) => m.bookId), ["3404438", "3404976"], "matchs Unibet avec date et 1N2 (sans vainqueur final ni match sans date)");
eq(ul[0], { book: "unibet_fr", bookId: "3404438", sr: null, home: "Hull City", away: "Tottenham", kickoff: "2026-12-14T20:00:00.000Z", league: "Premier League", country: "Angleterre", h2h: { 1: 4.3, X: 3.7, 2: 1.8 } }, "match Unibet complet");
eq(ul[1].kickoff, "2027-07-19T11:30:00.000Z", "date Unibet en heure d'été");

// Fusion des trois bookmakers en une seule liste de matchs
const now = "2026-12-14T10:00:00.000Z";
let rows = b.mergeListed([], wl, now);
eq(rows.map((r) => r.id).sort(), ["sr:72036356", "sr:75807060"], "lignes créées depuis Winamax (identifiant Sportradar)");
const all = [...rows];
for (const r of b.mergeListed(all, bl, now)) if (!all.includes(r)) all.push(r);
eq(all.length, 3, "Brest - Marseille ajouté par Betclic seulement");
const lyon = all.find((r) => r.id === "sr:72036356");
eq(Object.keys(lyon.odds).sort(), ["betclic_fr", "winamax_fr"], "Betclic rattaché par l'identifiant Sportradar");
eq(lyon.betclic_id, "1294286842785793", "identifiant Betclic conservé");
const hull = { ...wl.find((m) => m.home === "Hull City"), book: "unibet_fr", bookId: "3404438", sr: null, home: "Hull", away: "Tottenham Hotspur", h2h: { 1: 4.3, X: 3.7, 2: 1.8 } };
const merged = b.mergeListed([all.find((r) => r.id === "sr:75807060")], [hull], now);
eq([merged.length, merged[0].id, merged[0].unibet_id], [1, "sr:75807060", "3404438"], "Unibet rattaché par équipes et horaire");
eq(merged[0].odds.unibet_fr, { 1: 4.3, X: 3.7, 2: 1.8 }, "cote Unibet ajoutée");
eq(merged[0].home_team, "Hull City", "les noms Winamax restent");
eq([lyon.home_form, lyon.home_rank], ["WWDLW", 6], "forme et classement copiés dans le catalogue");
const other = { ...hull, bookId: "1", home: "Leeds", away: "Everton" };
eq(b.mergeListed([merged[0]], [other], now)[0].id, "ub:1", "match différent au même horaire : nouvelle ligne");
const late = { ...hull, bookId: "2", kickoff: new Date(Date.parse(hull.kickoff) + 3 * 3600000).toISOString() };
eq(b.mergeListed([merged[0]], [late], now)[0].id, "ub:2", "mêmes équipes trois heures plus tard : nouvelle ligne");
eq(merged[0].search, "hull city tottenham premier league angleterre", "texte de recherche sans accents");
eq(b.teamScore({ home: "Paris SG", away: "Olympique de Marseille" }, { home: "Paris Saint-Germain", away: "Marseille" }) >= 0.6, true, "PSG - OM reconnu");
eq(b.teamScore({ home: "Juventus Turin", away: "AC Monza" }, { home: "Juventus", away: "Monza" }) >= 0.6, true, "Juventus - Monza reconnu");
eq(b.teamScore({ home: "Lens", away: "Lille" }, { home: "Lyon", away: "Nice" }) < 0.6, true, "affiches différentes séparées");
eq(b.teamScore({ home: "Athletic Bilbao", away: "Real Betis" }, { home: "Ath. Bilbao", away: "Betis Séville" }) >= 0.6, true, "noms Unibet abrégés reconnus");
eq(b.teamScore({ home: "Real Sociedad B", away: "Córdoba" }, { home: "RealSociedad B", away: "Cordoba" }) >= 0.6, true, "noms collés reconnus");
eq(b.teamScore({ home: "Andorra", away: "Cádiz" }, { home: "FC Andorra", away: "Cadix" }) >= 0.6, true, "noms traduits reconnus");
eq(b.teamScore({ home: "Racing Santander", away: "Athletic Bilbao" }, { home: "Santander", away: "Ath. Bilbao" }) >= 0.6, true, "Santander reconnu");
eq(b.teamScore({ home: "Real Sociedad", away: "Cordoba" }, { home: "Real Sociedad B", away: "Cordoba" }), 0, "équipe réserve jamais confondue");
eq(b.teamScore({ home: "Lyon (F)", away: "PSG (F)" }, { home: "Lyon", away: "PSG" }), 0, "équipe féminine jamais confondue");
eq(b.teamScore({ home: "Bayonne", away: "Angers" }, { home: "Aviron Bayonnais", away: "Angers SCO" }, true) >= 0.6, true, "même minute, une équipe sûre suffit");
eq(b.teamScore({ home: "Inter", away: "Lecce" }, { home: "Inter Miami", away: "Orlando City" }) < 0.6, true, "Inter et Inter Miami séparés");

console.log(`✔ ${n} tests cotes Winamax/Betclic/Unibet passés`);
