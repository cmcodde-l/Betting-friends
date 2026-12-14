import { useEffect, useState } from "react";
import { callFn } from "../lib/supabase";
import { loadMatchInfo } from "../lib/data";
import { formStats, whenShort } from "../lib/format";
import type { Brief, Fixture, MatchEvent, Outcome, Result, TicketPick } from "../lib/types";
import { Icon, Loading, Sheet } from "./ui";

type Info = { event: MatchEvent | null; fixtures: Fixture[]; results: Result[] };
type BriefState = { status: "loading" } | { status: "ok"; brief: Brief; at: string } | { status: "no_key" } | { status: "error"; message: string };

// Fiche d'un match : l'avis de Claude (équipes, match, recommandation, sans les cotes),
// puis les données sur lesquelles il s'appuie (forme, classement, résultats, calendrier).
export function MatchInfo({ pick, locked, onReplace, onRemove, onClose }: {
  pick: TicketPick;
  locked: boolean;
  onReplace: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [brief, setBrief] = useState<BriefState>({ status: "loading" });

  useEffect(() => {
    loadMatchInfo({ event_id: pick.event_id, home: pick.home, away: pick.away, kickoff: pick.kickoff })
      .then(setInfo)
      .catch(() => setInfo({ event: null, fixtures: [], results: [] }));
    callFn<{ brief: Brief | null; generated_at?: string; reason?: string }>("match-brief", {
      body: { event_id: pick.event_id, home: pick.home, away: pick.away, league: pick.league, country: pick.country, kickoff: pick.kickoff },
    })
      .then((r) => setBrief(r.brief ? { status: "ok", brief: r.brief, at: r.generated_at ?? "" } : r.reason === "no_key" ? { status: "no_key" } : { status: "error", message: "Résumé indisponible" }))
      .catch((e) => setBrief({ status: "error", message: e.message }));
  }, [pick.event_id, pick.home, pick.away, pick.kickoff, pick.league, pick.country]);

  const m = info?.event;
  const home = m?.home_team ?? pick.home, away = m?.away_team ?? pick.away;
  const name = (o: Outcome) => (o === "1" ? `Victoire ${home}` : o === "2" ? `Victoire ${away}` : "Match nul");

  return (
    <Sheet title={`${pick.home} – ${pick.away}`} onClose={onClose} tall>
      <div className="sheet-scroll">
        <div className="info">
          <p className="info-sub">
            {[pick.league, pick.country].filter(Boolean).join(", ")} — {whenShort(pick.kickoff)}
            {pick.status === "live" && pick.score && <b className="live-tag"> En direct {pick.minute ? `${pick.minute}'` : ""} {pick.score}</b>}
            {pick.status === "ended" && pick.score && <b> Terminé {pick.score}</b>}
          </p>

          <section className="info-card brief">
            <h3>L'avis de Claude</h3>
            {brief.status === "loading" ? (
              <div className="brief-loading"><div className="spinner" /> <span className="muted">Claude analyse le match…</span></div>
            ) : brief.status === "no_key" ? (
              <p className="muted">Le résumé rédigé par Claude s'active dès que la clé Claude est ajoutée sur le serveur de l'app.</p>
            ) : brief.status === "error" ? (
              <p className="muted">Résumé indisponible pour l'instant ({brief.message}).</p>
            ) : (
              <>
                <div className="verdict">
                  <span className="verdict-pick">{brief.brief.pick === "X" ? "N" : brief.brief.pick}</span>
                  <span className="grow">
                    <b>{name(brief.brief.pick)}</b>
                    <small>Confiance {brief.brief.confidence}{pick.pick === brief.brief.pick ? " — comme votre choix" : " — différent de votre choix"}</small>
                  </span>
                </div>
                <ul className="reasons">
                  {brief.brief.reasons.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
                <p className="caution"><Icon name="flag" size={14} /> {brief.brief.caution}</p>
                <h4>Le match</h4>
                <p>{brief.brief.match}</p>
                <h4>{home}</h4>
                <p>{brief.brief.home}</p>
                <h4>{away}</h4>
                <p>{brief.brief.away}</p>
                <p className="muted small">Analyse automatique sans les cotes, à partir des connaissances de Claude et des données ci-dessous. Aucune garantie.</p>
              </>
            )}
          </section>

          {!info ? (
            <Loading inline />
          ) : (
            <>
              {(m?.home_form || m?.away_form || m?.home_rank || m?.away_rank) && (
                <section className="info-card">
                  <h3>Forme et classement</h3>
                  {[{ team: home, form: m?.home_form, rank: m?.home_rank }, { team: away, form: m?.away_form, rank: m?.away_rank }].map((x) => {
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

              {info.results.length > 0 && (
                <section className="info-card">
                  <h3>Derniers résultats</h3>
                  <ul className="results">
                    {info.results.slice(0, 6).map((r) => (
                      <li key={r.id}>
                        <span className="muted">{whenShort(r.kickoff)}</span>
                        <span className="grow">{r.home_team} <b>{r.ft_home}-{r.ft_away}</b> {r.away_team}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="info-card">
                <h3>Prochains matchs</h3>
                {[home, away].map((team) => {
                  const list = info.fixtures.filter((f) => f.id !== pick.event_id && (f.home_team === team || f.away_team === team)).slice(0, 3);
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
            </>
          )}

          {!locked && (
            <div className="row-btns">
              <button className="btn" onClick={() => { onClose(); onReplace(); }}><Icon name="swap" /> Remplacer</button>
              <button className="btn danger" onClick={() => { onClose(); onRemove(); }}><Icon name="trash" /> Retirer</button>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
