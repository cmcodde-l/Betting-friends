// Lecture d'un match à partir des données disponibles gratuitement :
// cotes des 3 bookmakers, forme et classement (Winamax), calendrier des équipes (catalogue).
import { bestOdds, bookName, fmtOdds, formStats, oddOf, probabilities } from "./format";
import type { Book, MatchEvent, Outcome } from "./types";

export type Fixture = { id: string; commence_time: string; home_team: string; away_team: string; league: string | null };
export type Insight = { tone: "plus" | "warn" | "info"; text: string };

const pct = (p: number) => `${Math.round(p * 100)} %`;
const DAY = 86400000;
const dayName = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric" });

export function insights(m: MatchEvent, opts: { pick?: Outcome; book: Book; fixtures?: Fixture[] }): Insight[] {
  const out: Insight[] = [];
  const name = (o: Outcome) => (o === "1" ? m.home_team : o === "2" ? m.away_team : "le nul");
  const probs = probabilities(m.odds);

  if (probs) {
    const gap = Math.abs(probs["1"] - probs["2"]);
    const fav: Outcome = probs["1"] >= probs["2"] ? "1" : "2";
    if (gap < 0.1) {
      out.push({ tone: "info", text: `Match très serré selon les cotes : ${pct(probs["1"])} contre ${pct(probs["2"])}, nul à ${pct(probs.X)}.` });
    } else {
      out.push({ tone: "info", text: `${name(fav)} est favori (${pct(probs[fav])} de chances selon les cotes).` });
    }
    if (opts.pick) {
      const p = probs[opts.pick];
      if (p >= 0.7) out.push({ tone: "plus", text: `Ton choix (${name(opts.pick)}) est solide : ${pct(p)}. La cote est faible, mais il sécurise un combiné.` });
      else if (p < 0.3) out.push({ tone: "warn", text: `Ton choix (${name(opts.pick)}) est risqué : ${pct(p)} seulement selon les cotes.` });
      else if (opts.pick !== fav || gap < 0.1) out.push({ tone: "info", text: `Ton choix (${name(opts.pick)}) : ${pct(p)} de chances selon les cotes.` });
    }
  }

  // Meilleure cote ailleurs que chez son bookmaker
  if (opts.pick) {
    const best = bestOdds(m.odds)[opts.pick];
    const mine = oddOf(m.odds, opts.book, opts.pick);
    if (best && mine && best.book !== opts.book && best.odd - mine >= 0.05) {
      out.push({ tone: "plus", text: `Meilleure cote chez ${bookName(best.book)} : ${fmtOdds(best.odd)} (${fmtOdds(mine)} chez ${bookName(opts.book)}).` });
    }
  }

  // Forme et classement
  const fh = formStats(m.home_form), fa = formStats(m.away_form);
  if (fh.n && fa.n) {
    const diff = fh.points - fa.points;
    if (Math.abs(diff) >= 5) {
      const [better, bp, wp] = diff > 0 ? [m.home_team, fh.points, fa.points] : [m.away_team, fa.points, fh.points];
      out.push({ tone: "info", text: `${better} est en bien meilleure forme : ${bp} points pris sur les ${fh.n} derniers matchs, contre ${wp}.` });
      if (probs) {
        const fav = probs["1"] >= probs["2"] ? m.home_team : m.away_team;
        if (fav !== better && Math.abs(probs["1"] - probs["2"]) >= 0.1) {
          out.push({ tone: "warn", text: `Attention : ${fav} est favori mais reste sur de moins bons résultats.` });
        }
      }
    } else {
      out.push({ tone: "info", text: `Formes proches : ${fh.points} points pour ${m.home_team}, ${fa.points} pour ${m.away_team} sur les ${fh.n} derniers matchs.` });
    }
  }
  if (m.home_rank && m.away_rank && Math.abs(m.home_rank - m.away_rank) >= 6) {
    out.push({ tone: "info", text: `Écart au classement : ${m.home_team} ${m.home_rank}e, ${m.away_team} ${m.away_rank}e.` });
  }

  // Calendrier : match rapproché avant ou après (rotation, fatigue)
  const t = Date.parse(m.commence_time);
  for (const team of [m.home_team, m.away_team]) {
    const games = (opts.fixtures ?? []).filter((f) => f.id !== m.id && (f.home_team === team || f.away_team === team));
    const next = games.filter((f) => Date.parse(f.commence_time) > t).sort((a, b) => a.commence_time.localeCompare(b.commence_time))[0];
    const prev = games.filter((f) => Date.parse(f.commence_time) < t).sort((a, b) => b.commence_time.localeCompare(a.commence_time))[0];
    if (next && Date.parse(next.commence_time) - t <= 4 * DAY) {
      out.push({ tone: "warn", text: `${team} rejoue dès ${dayName(next.commence_time)}${next.league ? ` (${next.league})` : ""} : risque de rotation.` });
    }
    if (prev && t - Date.parse(prev.commence_time) <= 3 * DAY) {
      out.push({ tone: "warn", text: `${team} a joué ${dayName(prev.commence_time)} : récupération courte.` });
    }
  }
  return out;
}
