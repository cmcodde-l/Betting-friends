// Ticket « Betsy » : une base de combiné choisie selon l'analyse de Betsy, pour une fourchette de cote totale.
export type Level = { key: string; name: string; min: number; max: number; hint: string };

export const LEVELS: Level[] = [
  { key: "petit", name: "Petit joueur", min: 2, max: 10, hint: "Cote totale de 2 à 10" },
  { key: "joueur", name: "Joueur", min: 10, max: 40, hint: "Cote totale de 10 à 40" },
  { key: "bon", name: "Bon joueur", min: 40, max: 150, hint: "Cote totale de 40 à 150" },
  { key: "tres", name: "Très joueur", min: 150, max: 600, hint: "Cote totale de 150 à 600" },
];

export type Cand = { id: string; odd: number; w: number }; // w : confiance de Betsy (poids)
export const MAX_LEGS = 10;
export const MIN_LEGS = 2; // un combiné, pas un simple pari

// Tire au hasard, en favorisant les paris les plus sûrs, jusqu'à tomber dans la fourchette ;
// garde le meilleur essai (confiance moyenne la plus haute, puis moins de matchs).
export function planTicket(cands: Cand[], min: number, max: number, rng: () => number = Math.random, tries = 600): Cand[] | null {
  let best: Cand[] | null = null;
  let bestScore = -Infinity;
  for (let t = 0; t < tries; t++) {
    const order = cands
      .map((c) => ({ c, k: Math.pow(rng(), 1 / c.w) }))
      .sort((a, b) => b.k - a.k)
      .map((x) => x.c);
    const legs: Cand[] = [];
    let prod = 1;
    for (const c of order) {
      if (legs.length >= MAX_LEGS) break;
      if (prod * c.odd > max) continue;
      legs.push(c);
      prod *= c.odd;
      if (prod >= min && legs.length >= MIN_LEGS) break;
    }
    if (prod < min || prod > max || legs.length < MIN_LEGS) continue;
    const score = legs.reduce((s, c) => s + c.w, 0) / legs.length - legs.length * 0.03;
    if (score > bestScore) { bestScore = score; best = legs; }
  }
  return best;
}

export const totalOf = (legs: { odd: number }[]) => Math.round(legs.reduce((p, c) => p * c.odd, 1) * 100) / 100;
