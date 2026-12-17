// Ticket « Betsy » : une base de combiné choisie selon l'analyse de Betsy, pour une fourchette de cote totale.
export const MAX_LEGS = 10;
export const MIN_LEGS = 2;

// Un match, avec ses issues classées par probabilité selon Betsy (la 1re est son pronostic).
export type Opt = { pick: string; odd: number; p: number };
export type Cand = { id: string; opts: Opt[] };
export type Planned = { id: string; opt: Opt; second: boolean };

const prodOf = (legs: Planned[]) => legs.reduce((a, l) => a * l.opt.odd, 1);

// Choisit `n` matchs dont la cote totale atteint au moins `min`.
// On part du pronostic de Betsy pour chaque match ; tant que la cote est trop basse, on passe au 2e choix
// (cote plus haute, un peu moins probable) là où la montée de cote coûte le moins en probabilité.
// Parmi plusieurs tirages, on garde la combinaison la plus probable.
export function planByMin(cands: Cand[], n: number, min: number, rng: () => number = Math.random, tries = 800): { legs: Planned[] | null; maxFound: number } {
  const pool = cands.filter((c) => c.opts.length > 0);
  if (pool.length < n) return { legs: null, maxFound: 0 };
  let best: Planned[] | null = null;
  let bestScore = -Infinity;
  let maxFound = 0;
  for (let t = 0; t < tries; t++) {
    const chosen = pool
      .map((c) => ({ c, k: Math.pow(rng(), 1 / Math.max(c.opts[0].p, 0.05)) }))
      .sort((a, b) => b.k - a.k)
      .slice(0, n)
      .map((x) => x.c);
    const legs: Planned[] = chosen.map((c) => ({ id: c.id, opt: c.opts[0], second: false }));
    // montée de cote : 2e choix si sa cote est plus haute
    while (prodOf(legs) < min) {
      let bi = -1, bestRatio = Infinity;
      legs.forEach((l, i) => {
        if (l.second) return;
        const alt = chosen[i].opts[1];
        if (!alt || alt.odd <= l.opt.odd) return;
        const cost = Math.log(l.opt.p / Math.max(alt.p, 0.01)); // probabilité perdue
        const gain = Math.log(alt.odd / l.opt.odd);             // cote gagnée
        const ratio = cost / gain;
        if (ratio < bestRatio) { bestRatio = ratio; bi = i; }
      });
      if (bi < 0) break;
      legs[bi] = { id: legs[bi].id, opt: chosen[bi].opts[1], second: true };
    }
    const total = prodOf(legs);
    maxFound = Math.max(maxFound, total);
    if (total < min) continue;
    const score = legs.reduce((s, l) => s + Math.log(Math.max(l.opt.p, 0.01)), 0);
    if (score > bestScore) { bestScore = score; best = legs; }
  }
  return { legs: best, maxFound };
}

export const totalOf = (legs: { odd: number }[]) => Math.round(legs.reduce((p, c) => p * c.odd, 1) * 100) / 100;
