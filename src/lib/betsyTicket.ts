// Ticket « Betsy » : une base de combiné choisie selon l'analyse de Betsy, pour une fourchette de cote totale.
// Jauge logarithmique de 10 à 1000+ (position 0..1000)
export const TICKS = [10, 50, 100, 300, 1000];
export const oddsToPos = (o: number) => Math.round((Math.log10(Math.min(Math.max(o, 10), 1000)) - 1) / 2 * 1000);
export function posToOdds(pos: number): number {
  const o = Math.pow(10, 1 + (pos / 1000) * 2);
  if (o < 20) return Math.round(o);
  if (o < 100) return Math.round(o / 2) * 2;
  if (o < 200) return Math.round(o / 5) * 5;
  if (o < 500) return Math.round(o / 10) * 10;
  return Math.round(o / 50) * 50;
}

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
