import { useEffect, useState } from "react";
import { loadMatchInfo } from "../lib/data";
import { bestOdds, BOOKS, fmtOdds, formStats, OUTCOMES, outcomeShort, probabilities, whenShort } from "../lib/format";
import { type Fixture, insights } from "../lib/insights";
import type { Book, MatchEvent, Outcome, TicketPick } from "../lib/types";
import { BookBadge, Loading, Sheet } from "./ui";

// Fiche d'un match : probabilités, meilleures cotes, forme, calendrier et lecture du match
export function MatchInfo({ pick, book, onClose }: { pick: TicketPick; book: Book; onClose: () => void }) {
  const [data, setData] = useState<{ event: MatchEvent | null; fixtures: Fixture[] } | null>(null);
  useEffect(() => {
    loadMatchInfo(pick.event_id).then(setData).catch(() => setData({ event: null, fixtures: [] }));
  }, [pick.event_id]);

  // Si le match a quitté le catalogue (terminé depuis longtemps), on garde les cotes du ticket
  const m: MatchEvent | null = data
    ? data.event ?? { id: pick.event_id, league: pick.league, country: pick.country, commence_time: pick.kickoff, home_team: pick.home, away_team: pick.away, odds: pick.odds }
    : null;

  return (
    <Sheet title={`${pick.home} – ${pick.away}`} onClose={onClose} tall>
      <div className="sheet-scroll">
        {!m ? (
          <Loading inline />
        ) : (
          <MatchInfoBody m={m} pick={pick} book={book} fixtures={data!.fixtures} />
        )}
      </div>
    </Sheet>
  );
}

function MatchInfoBody({ m, pick, book, fixtures }: { m: MatchEvent; pick: TicketPick; book: Book; fixtures: Fixture[] }) {
  const probs = probabilities(m.odds);
  const best = bestOdds(m.odds);
  const notes = insights(m, { pick: pick.pick, book, fixtures });
  const label = (o: Outcome) => (o === "1" ? m.home_team : o === "2" ? m.away_team : "Nul");
  const upcoming = (team: string) =>
    fixtures
      .filter((f) => f.id !== m.id && (f.home_team === team || f.away_team === team) && Date.parse(f.commence_time) > Date.now())
      .slice(0, 3);

  return (
    <div className="info">
      <p className="info-sub">
        {[m.league, m.country].filter(Boolean).join(", ")} — {whenShort(m.commence_time)}
        {pick.status === "live" && pick.score && <b className="live-tag"> En direct {pick.minute ? `${pick.minute}'` : ""} {pick.score}</b>}
        {pick.status === "ended" && pick.score && <b> Terminé {pick.score}</b>}
      </p>

      {notes.length > 0 && (
        <section className="info-card">
          <h3>À retenir</h3>
          <ul className="notes">
            {notes.map((n, i) => <li key={i} className={n.tone}>{n.text}</li>)}
          </ul>
        </section>
      )}

      {probs && (
        <section className="info-card">
          <h3>Chances selon les cotes</h3>
          <div className="probs">
            {OUTCOMES.map((o) => (
              <div key={o} className={`prob ${pick.pick === o ? "mine" : ""}`}>
                <span className="prob-label">{label(o)}</span>
                <span className="prob-bar"><i style={{ width: `${Math.round(probs[o] * 100)}%` }} /></span>
                <b>{Math.round(probs[o] * 100)} %</b>
              </div>
            ))}
          </div>
          <p className="muted small">Moyenne des bookmakers, marge retirée.</p>
        </section>
      )}

      <section className="info-card">
        <h3>Cotes des trois bookmakers</h3>
        <table className="odds-table">
          <thead>
            <tr><th />{OUTCOMES.map((o) => <th key={o}>{outcomeShort(o)}</th>)}</tr>
          </thead>
          <tbody>
            {BOOKS.map((b) => (
              <tr key={b.key} className={b.key === book ? "mine" : ""}>
                <th><BookBadge book={b.key} size={18} /> {b.name}</th>
                {OUTCOMES.map((o) => {
                  const v = m.odds?.[b.key]?.[o];
                  const top = v && best[o]?.odd === v;
                  return <td key={o} className={top ? "best" : ""}>{fmtOdds(v)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">En gras : la meilleure cote pour chaque issue.</p>
      </section>

      {(m.home_form || m.away_form || m.home_rank || m.away_rank) && (
        <section className="info-card">
          <h3>Forme et classement</h3>
          {[{ team: m.home_team, form: m.home_form, rank: m.home_rank }, { team: m.away_team, form: m.away_form, rank: m.away_rank }].map((x) => {
            const f = formStats(x.form);
            return (
              <div key={x.team} className="form-row">
                <span className="form-team">{x.team}{x.rank ? <small> {x.rank}e</small> : null}</span>
                <span className="form-chips">
                  {f.chips.map((c, i) => <i key={i} className={`fc ${c}`}>{c}</i>)}
                </span>
                {f.n > 0 && <small className="muted">{f.points} pts</small>}
              </div>
            );
          })}
          <p className="muted small">5 derniers matchs : V victoire, N nul, D défaite. Classement du championnat.</p>
        </section>
      )}

      <section className="info-card">
        <h3>Prochains matchs</h3>
        {[m.home_team, m.away_team].map((team) => {
          const list = upcoming(team);
          return (
            <div key={team} className="next">
              <b>{team}</b>
              {list.length === 0 ? (
                <p className="muted small">Aucun autre match proposé par les bookmakers pour l'instant.</p>
              ) : (
                <ul>
                  {list.map((f) => (
                    <li key={f.id}>
                      <span className="muted">{whenShort(f.commence_time)}</span> {f.home_team === team ? `contre ${f.away_team}` : `à ${f.home_team}`}
                      {f.league && <small className="muted"> ({f.league})</small>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
