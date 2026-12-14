import { fmtOdds, oddOf, outcomeShort, OUTCOMES, parseScore, pickLabel, pickOutlook, started, whenShort } from "../lib/format";
import type { Book, Outcome, TicketPick } from "../lib/types";

// Ticket verrouillé : où en est chaque match, d'un coup d'œil, avec les matchs en direct en grand.
// En direct : signalé par le bookmaker, ou commencé il y a moins de 3 h sans résultat connu
export const isLive = (p: TicketPick) =>
  p.result === "pending" && p.status !== "ended" && (p.status === "live" || (started(p.kickoff) && Date.now() - Date.parse(p.kickoff) < 3 * 3600000));
const waiting = (p: TicketPick) => p.result === "pending" && !isLive(p) && started(p.kickoff);

function segment(p: TicketPick): string {
  if (p.result === "won") return "won";
  if (p.result === "lost") return "lost";
  if (p.result === "void") return "void";
  return isLive(p) ? "live" : waiting(p) ? "wait" : "todo";
}

export function LiveBoard({ picks, book, onOpen }: { picks: TicketPick[]; book: Book; onOpen: (p: TicketPick) => void }) {
  const won = picks.filter((p) => p.result === "won").length;
  const lost = picks.filter((p) => p.result === "lost").length;
  const live = picks.filter(isLive);
  const wait = picks.filter(waiting).length;
  const todo = picks.filter((p) => p.result === "pending" && !isLive(p) && !waiting(p)).length;
  const next = picks.filter((p) => p.result === "pending" && !isLive(p) && !waiting(p)).sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff))[0];
  const parts = [
    `${won}/${picks.length} validé${won > 1 ? "s" : ""}`,
    live.length > 0 && `${live.length} en direct`,
    wait > 0 && `${wait} en attente du résultat`,
    todo > 0 && `${todo} à venir`,
    lost > 0 && `${lost} perdu${lost > 1 ? "s" : ""}`,
  ].filter(Boolean);

  return (
    <section className={`live-board ${live.length ? "has-live" : ""}`} aria-label="Suivi du ticket">
      <div className="lb-head">
        <h3>{live.length ? <><span className="live-dot" /> En direct</> : "Suivi du ticket"}</h3>
        <span className="lb-sum">{parts.join(" · ")}</span>
      </div>
      <div className="lb-prog" role="img" aria-label={parts.join(", ")}>
        {picks.map((p) => <i key={p.id} className={`seg ${segment(p)}`} />)}
      </div>
      {live.length === 0 && next && <p className="lb-next">Prochain coup d'envoi : {whenShort(next.kickoff).toLowerCase()}.</p>}
      {live.map((p) => {
        const sc = parseScore(p.score);
        const out = pickOutlook(p);
        const now: Outcome | null = sc ? (sc[0] > sc[1] ? "1" : sc[0] < sc[1] ? "2" : "X") : null;
        const min = p.minute ?? null;
        const pct = min === null ? null : Math.max(2, Math.min(100, (min / 90) * 100));
        return (
          <button key={p.id} className={`live-card ${out ?? ""}`} onClick={() => onOpen(p)} aria-label={`${p.home} ${sc ? sc.join(" à ") : ""} ${p.away}`}>
            <span className="lc-top">
              <span className="lc-tag"><span className="live-dot" /> {min === null ? "En cours" : min > 90 ? `90+${min - 90}'` : `${min}'`}</span>
              <span className="lc-league">{p.league}</span>
            </span>
            {pct !== null && (
              <span className="lc-clock" aria-hidden="true">
                <i style={{ width: `${pct}%` }} />
                <b style={{ left: `${pct}%` }} />
                <em>45'</em>
              </span>
            )}
            <span className="lc-score">
              <span className={`lc-team ${p.pick === "1" ? "chosen" : ""}`}>{p.home}</span>
              <b className="lc-num">{sc ? <>{sc[0]}<i>–</i>{sc[1]}</> : "– –"}</b>
              <span className={`lc-team right ${p.pick === "2" ? "chosen" : ""}`}>{p.away}</span>
            </span>
            <span className="lc-strip" aria-label={out ? (out === "ok" ? "Ton choix est bon pour l'instant" : "Ton choix est battu pour l'instant") : undefined}>
              {OUTCOMES.map((o) => (
                <span key={o} className={`${now === o ? "now" : ""} ${p.pick === o ? "mine" : ""}`}>
                  <b>{outcomeShort(o)}</b>
                  <small>{now === o ? "Score actuel" : ""}{now === o && p.pick === o ? " · " : ""}{p.pick === o ? "Ton choix" : ""}</small>
                </span>
              ))}
            </span>
            <span className="lc-foot">
              <span>{pickLabel(p)} · <b>{fmtOdds(oddOf(p.odds, book, p.pick))}</b></span>
              {out && <span className={`lc-out ${out}`}>{out === "ok" ? "Dans les clous" : "À la peine"}</span>}
            </span>
          </button>
        );
      })}
    </section>
  );
}
