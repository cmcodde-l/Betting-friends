import { fmtOdds, isOneX2, untracked, outcomeShort, pickLabel, pickOdd, OUTCOMES, parseScore, pickOutlook, started, whenShort } from "../lib/format";
import type { Book, TicketPick } from "../lib/types";
import type { BriefEntry } from "../lib/briefs";
import { forecast } from "../lib/liveModel";

// Ticket verrouillé : où en est chaque match, d'un coup d'œil, avec les matchs en direct en grand.
// En direct : signalé par le bookmaker, ou commencé il y a moins de 3 h sans résultat connu
export const isLive = (p: TicketPick) =>
  p.result === "pending" && !untracked(p) && p.status !== "ended" && (p.status === "live" || (started(p.kickoff) && Date.now() - Date.parse(p.kickoff) < 3 * 3600000));
const waiting = (p: TicketPick) => p.result === "pending" && !untracked(p) && !isLive(p) && started(p.kickoff);

function segment(p: TicketPick): string {
  if (p.result === "won") return "won";
  if (p.result === "lost") return "lost";
  if (p.result === "void") return "void";
  return isLive(p) ? "live" : waiting(p) ? "wait" : "todo";
}

export function LiveBoard({ picks, book, briefs, onOpen }: { picks: TicketPick[]; book: Book; briefs?: Map<string, BriefEntry>; onOpen: (p: TicketPick) => void }) {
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
        const min = p.minute ?? null;
        const pct = min === null ? 0 : Math.max(2, Math.min(100, (min / 90) * 100));
        const one = isOneX2(p) && p.custom_odds == null;
        const f = one ? forecast(p, book) : null;
        const be = briefs?.get(p.event_id);
        const betsy = one && be?.state === "ok" ? be.brief.pick : null;
        const top = f?.scores[0];
        return (
          <button key={p.id} className={`live-card ${out ?? ""}`} onClick={() => onOpen(p)}>
            <i className="lc-line" style={{ width: `${pct}%` }} aria-hidden="true" />
            <span className="lc-top">
              <span className="lc-tag"><span className="live-dot" /> {min === null ? "En cours" : min > 90 ? `90+${min - 90}'` : `${min}'`}</span>
              <span className="lc-league">{p.league}</span>
              <span className={`lc-mine ${out ?? ""}`}>{one ? `Mon choix ${outcomeShort(p.pick)}` : `Mon pari : ${pickLabel(p)}`} · {fmtOdds(pickOdd(p, book))}</span>
            </span>
            <span className="lc-score">
              <span className={`lc-team ${p.pick === "1" ? "chosen" : ""}`}>{p.home}</span>
              <b className="lc-num">{sc ? <>{sc[0]}<i>–</i>{sc[1]}</> : "– –"}</b>
              <span className={`lc-team right ${p.pick === "2" ? "chosen" : ""}`}>{p.away}</span>
            </span>
            {f ? (
              <>
                <span className="lc-prob" role="img" aria-label={`Probabilités : ${OUTCOMES.map((o) => `${outcomeShort(o)} ${Math.round(f.win[o] * 100)} %`).join(", ")}`}>
                  {OUTCOMES.map((o) => (
                    <span key={o} className={`${o === "1" ? "h" : o === "X" ? "d" : "a"} ${p.pick === o ? "mine" : ""}`} style={{ flexGrow: Math.max(f.win[o], 0.08) }}>
                      <b>{outcomeShort(o)}</b> {Math.round(f.win[o] * 100)} %
                    </span>
                  ))}
                </span>
                <span className="lc-foot">
                  <span>Score final probable <b>{top?.score}</b> ({Math.round((top?.p ?? 0) * 100)} %)</span>
                  {betsy && <span className="lc-betsy">✦ Betsy avait dit {outcomeShort(betsy)}</span>}
                </span>
              </>
            ) : !one ? null : betsy ? (
              <span className="lc-foot"><span className="muted-on-dark">Probabilités indisponibles (cotes manquantes)</span><span className="lc-betsy">✦ Betsy avait dit {outcomeShort(betsy)}</span></span>
            ) : null}
          </button>
        );
      })}
    </section>
  );
}
