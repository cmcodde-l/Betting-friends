import type { Book, Outcome, TicketPick } from "./types";
import { parseScore } from "./format";

// Probabilités en direct, calculées ici (aucune donnée payante) :
// 1. les cotes d'avant-match donnent une force relative des deux équipes (buts attendus sur 90 min) ;
// 2. on ne garde que la part du match qui reste à jouer ;
// 3. on ajoute ces buts possibles au score actuel (loi de Poisson) → probabilité de chaque issue et de chaque score final.
// Ce n'est pas un pronostic de bookmaker : un modèle simple, sans compos ni stats de tirs.

const fact = (n: number) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const pois = (k: number, l: number) => Math.exp(-l) * Math.pow(l, k) / fact(k);
const MAXG = 9;

function grid(lh: number, la: number): number[][] {
  const g: number[][] = [];
  for (let i = 0; i <= MAXG; i++) { g.push([]); for (let j = 0; j <= MAXG; j++) g[i].push(pois(i, lh) * pois(j, la)); }
  return g;
}
const outcomes = (g: number[][]) => {
  let h = 0, d = 0, a = 0;
  for (let i = 0; i <= MAXG; i++) for (let j = 0; j <= MAXG; j++) { if (i > j) h += g[i][j]; else if (i < j) a += g[i][j]; else d += g[i][j]; }
  return { h, d, a };
};

export function pickOdds(p: TicketPick, book: Book): Record<Outcome, number> | null {
  const o = (p.odds?.[book] ?? Object.values(p.odds ?? {}).find((x) => x && x["1"] && x["X"] && x["2"])) as Record<Outcome, number> | undefined;
  return o && o["1"] && o["X"] && o["2"] ? o : null;
}

// Buts attendus (domicile, extérieur) sur 90 min, retrouvés à partir des probabilités implicites des cotes
export function expectedGoals(odds: Record<Outcome, number>): [number, number] {
  const inv = { h: 1 / odds["1"], d: 1 / odds["X"], a: 1 / odds["2"] };
  const sum = inv.h + inv.d + inv.a;
  const target = (inv.h - inv.a) / sum;
  const total = 2.65 - 0.5 * inv.d / sum; // plus le nul est probable, moins il y a de buts
  let lo = -total + 0.05, hi = total - 0.05;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    const o = outcomes(grid((total + mid) / 2, (total - mid) / 2));
    if (o.h - o.a < target) lo = mid; else hi = mid;
  }
  const d = (lo + hi) / 2;
  return [(total + d) / 2, (total - d) / 2];
}

export type LiveForecast = {
  win: Record<Outcome, number>; // probabilités (0–1) de l'issue finale
  scores: { score: string; p: number }[]; // 3 scores finaux les plus probables
  goalsLeft: [number, number]; // buts encore attendus
  pre: Record<Outcome, number>; // probabilités d'avant-match (cotes sans marge)
};

export function forecast(p: TicketPick, book: Book): LiveForecast | null {
  const sc = parseScore(p.score);
  const odds = pickOdds(p, book);
  if (!sc || !odds) return null;
  const [lh, la] = expectedGoals(odds);
  const min = Math.min(p.minute ?? 45, 120);
  const left = min >= 90 ? 0.04 : Math.max(0.03, (90 - min) / 90);
  const g = grid(lh * left, la * left);
  const win = { "1": 0, X: 0, "2": 0 } as Record<Outcome, number>;
  const list: { score: string; p: number }[] = [];
  for (let i = 0; i <= MAXG; i++) for (let j = 0; j <= MAXG; j++) {
    const fh = sc[0] + i, fa = sc[1] + j;
    win[fh > fa ? "1" : fh < fa ? "2" : "X"] += g[i][j];
    list.push({ score: `${fh}–${fa}`, p: g[i][j] });
  }
  const tot = win["1"] + win.X + win["2"];
  for (const k of ["1", "X", "2"] as Outcome[]) win[k] /= tot;
  list.sort((a, b) => b.p - a.p);
  const inv = { "1": 1 / odds["1"], X: 1 / odds["X"], "2": 1 / odds["2"] };
  const s = inv["1"] + inv.X + inv["2"];
  return { win, scores: list.slice(0, 3).map((x) => ({ ...x, p: x.p / tot })), goalsLeft: [lh * left, la * left], pre: { "1": inv["1"] / s, X: inv.X / s, "2": inv["2"] / s } };
}

// Issue réelle d'un match terminé (d'après le score), pour comparer avec l'avis de départ
export function finalOutcome(p: TicketPick): Outcome | null {
  if (p.market && p.market !== "1x2") return null;
  if (p.result === "pending" || p.result === "void") return null;
  const sc = parseScore(p.score);
  return sc ? (sc[0] > sc[1] ? "1" : sc[0] < sc[1] ? "2" : "X") : null;
}
