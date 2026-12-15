import { useEffect, useState } from "react";
import { callFn } from "../lib/supabase";
import { loadMatchInfo } from "../lib/data";
import { fmtOdds, formStats, OUTCOMES, outcomeShort, whenShort } from "../lib/format";
import type { Book, Brief, Fixture, MatchContext, MatchEvent, Outcome, Result } from "../lib/types";
import { Icon, Loading, Sheet } from "./ui";
import type { LiveForecast } from "../lib/liveModel";

type Info = { event: MatchEvent | null; fixtures: Fixture[]; results: Result[] };
type BriefState = { status: "loading" } | { status: "ok"; brief: Brief; at: string } | { status: "no_key" } | { status: "error"; message: string };

export type InfoMatch = {
  event_id: string;
  home: string;
  away: string;
  league: string | null;
  country: string | null;
  kickoff: string;
  status?: "prematch" | "live" | "ended";
  score?: string | null;
  minute?: number | null;
};

// Fiche d'un match : l'analyse (équipes, match, recommandation, sans les cotes),
// puis les données sur lesquelles elle s'appuie (forme, classement, résultats, calendrier).
// Ouverte depuis le ticket (remplacer / retirer) ou depuis la sélection (ajouter avec 1, N ou 2).
export function MatchInfo({ match, current, locked, live, event, book, onPick, onReplace, onRemove, onClose }: {
  live?: LiveForecast | null; // probabilités en direct (match en cours)
  match: InfoMatch;
  current?: Outcome | null; // choix actuel dans le ticket
  locked?: boolean;
  event?: MatchEvent; // pour les cotes, côté sélection
  book?: Book;
  onPick?: (o: Outcome) => void;
  onReplace?: () => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const pick = match;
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

          {pick.status === "live" && (
            <section className="info-card livebox">
              <h3><span className="live-dot" /> En direct{pick.minute ? ` · ${pick.minute}'` : ""}</h3>
              {live ? (
                <>
                  <div className="lv-bars">
                    {OUTCOMES.map((o) => (
                      <div key={o} className={`lv-bar ${current === o ? "mine" : ""}`}>
                        <span className="lv-l">{o === "1" ? home : o === "2" ? away : "Match nul"}{current === o ? " · ton choix" : ""}</span>
                        <span className="lv-track"><i style={{ width: `${Math.round(live.win[o] * 100)}%` }} /><u style={{ left: `${Math.round(live.pre[o] * 100)}%` }} /></span>
                        <b>{Math.round(live.win[o] * 100)} %</b>
                      </div>
                    ))}
                  </div>
                  <p className="muted small">Le trait vertical = probabilité avant le match (d'après les cotes).</p>
                  <h4>Scores finaux les plus probables</h4>
                  <ul className="lv-scores">
                    {live.scores.map((x) => <li key={x.score}><b>{x.score}</b><span>{Math.round(x.p * 100)} %</span></li>)}
                  </ul>
                  <p className="muted small">Buts encore attendus : {home} {live.goalsLeft[0].toFixed(1)} · {away} {live.goalsLeft[1].toFixed(1)}. Calcul à partir du score, de la minute et des cotes d'avant-match : pas de stats de tirs ni de possession, aucune garantie.</p>
                </>
              ) : (
                <p className="muted">Probabilités indisponibles (score ou cotes manquants).</p>
              )}
            </section>
          )}

          <section className="info-card brief">
            <h3><Icon name="spark" size={16} /> {pick.status === "prematch" || !pick.status ? "L'analyse Betsy" : "Avis initial de Betsy"}</h3>
            {brief.status === "loading" ? (
              <div className="brief-loading"><div className="spinner" /> <span className="muted">Betsy analyse le match…</span></div>
            ) : brief.status === "no_key" ? (
              <p className="muted">L'analyse s'active dès qu'une clé d'IA est ajoutée sur le serveur de l'app.</p>
            ) : brief.status === "error" ? (
              <p className="muted">Résumé indisponible pour l'instant ({brief.message}).</p>
            ) : (
              <>
                <div className="verdict">
                  <span className="verdict-pick">{brief.brief.pick === "X" ? "N" : brief.brief.pick}</span>
                  <span className="grow">
                    <b>{name(brief.brief.pick)}</b>
                    <small>Confiance {brief.brief.confidence}{current ? (current === brief.brief.pick ? " — comme ton choix" : " — différent de ton choix") : ""}</small>
                  </span>
                </div>
                <ul className="reasons">
                  {(brief.brief.reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}
                </ul>
                <p className="caution"><Icon name="flag" size={14} /> {brief.brief.caution}</p>
                <h4>Le match</h4>
                <p>{brief.brief.match}</p>
                {brief.brief.goals && <p className="goals-line"><Icon name="ball" size={14} /> {brief.brief.goals}</p>}
                <h4>{home}</h4>
                <p>{brief.brief.home}</p>
                <h4>{away}</h4>
                <p>{brief.brief.away}</p>
                <p className="muted small">Analyse générée par une IA, sans les cotes, à partir des données ci-dessous. Elle peut se tromper : aucune garantie.</p>
              </>
            )}
          </section>

          {brief.status === "ok" && <ContextCards brief={brief.brief} home={home} away={away} />}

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

          {!locked && (onReplace || onRemove) && (
            <div className="row-btns">
              {onReplace && <button className="btn" onClick={() => { onClose(); onReplace(); }}><Icon name="swap" /> Remplacer</button>}
              {onRemove && <button className="btn danger" onClick={() => { onClose(); onRemove(); }}><Icon name="trash" /> Retirer</button>}
            </div>
          )}
        </div>
      </div>
          {onPick && (
        <div className="info-pick footer">
              <p className="muted small">{current ? "Dans ton ticket. Touche pour changer ou retirer." : "Ajouter ce match au ticket :"}</p>
              <div className="odds3 wide">
                {OUTCOMES.map((o) => (
                  <button key={o} className={`odd ${current === o ? "on" : ""}`} onClick={() => onPick(o)}>
                    <small>{outcomeShort(o)}</small>
                    <b>{fmtOdds(book ? event?.odds?.[book]?.[o] : null)}</b>
                  </button>
                ))}
              </div>
        </div>
      )}
    </Sheet>
  );
}

const dash = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? "–" : x.toFixed(d).replace(".", ","));
const pc = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${x} %`);
const FORM: Record<string, string> = { W: "V", D: "N", L: "D" };

// Stats chiffrées, face-à-face et absents : données de la source (pas écrites par l'IA)
function ContextCards({ brief, home, away }: { brief: Brief; home: string; away: string }) {
  const c = brief.context;
  if (!c) {
    return brief.context_note ? (
      <section className="info-card">
        <h3>Stats et absents</h3>
        <p className="muted small">Indisponibles pour ce match ({brief.context_note}). L'analyse repose alors sur la forme et le classement.</p>
      </section>
    ) : null;
  }
  const h = c.home, a = c.away;
  const rows: [string, string, string][] = [];
  if (h && a) {
    rows.push(
      ["Matchs joués", String(h.played ?? "–"), String(a.played ?? "–")],
      ["Buts marqués / match", dash(h.gf, 2), dash(a.gf, 2)],
      ["Buts encaissés / match", dash(h.ga, 2), dash(a.ga, 2)],
      [`Marqués ${"dom. / ext."}`, dash(h.venue_gf, 2), dash(a.venue_gf, 2)],
      [`Encaissés ${"dom. / ext."}`, dash(h.venue_ga, 2), dash(a.venue_ga, 2)],
      ["Sans encaisser", pc(h.clean_sheets_pct), pc(a.clean_sheets_pct)],
      ["Sans marquer", pc(h.failed_to_score_pct), pc(a.failed_to_score_pct)],
    );
    if (h.formation || a.formation) rows.push(["Schéma habituel", h.formation ?? "–", a.formation ?? "–"]);
  }
  const abs = c.absences;
  const list = (items: NonNullable<MatchContext["absences"]>["home"]) =>
    items.length === 0 ? (
      <p className="muted small">Aucun absent signalé.</p>
    ) : (
      <ul className="absents">
        {items.map((x, i) => (
          <li key={i} className={x.role === "titulaire" ? "key" : ""}>
            <span className={`abs-st ${x.status === "Suspendu" ? "susp" : x.status === "Incertain" ? "doubt" : "inj"}`}>{x.status}</span>
            <span className="grow">
              <b>{x.name}</b>
              <small className="muted">{[x.position, x.reason].filter(Boolean).join(" · ")}</small>
            </span>
            {x.role && <span className={`abs-role ${x.role === "titulaire" ? "t" : ""}`}>{x.role === "titulaire" ? `Titulaire${x.starts !== null ? ` · ${x.starts}` : ""}` : x.role === "rotation" ? "Rotation" : "Peu utilisé"}</span>}
          </li>
        ))}
      </ul>
    );
  return (
    <>
      {rows.length > 0 && h && a && (
        <section className="info-card stat-card">
          <h3>Les chiffres</h3>
          <div className="stat-head"><span /><b>{home}</b><b>{away}</b></div>
          {h.form && a.form && (
            <div className="stat-row">
              <span>Forme (5 derniers)</span>
              {[h.form, a.form].map((f, i) => (
                <span key={i} className="form-dots">{[...f.slice(-5)].map((ch, k) => <i key={k} className={`fd-${ch}`}>{FORM[ch] ?? ch}</i>)}</span>
              ))}
            </div>
          )}
          {rows.map(([label, x, y]) => (
            <div key={label} className="stat-row"><span>{label}</span><b>{x}</b><b>{y}</b></div>
          ))}
          <p className="muted small">« dom. » = {home} à domicile, « ext. » = {away} à l'extérieur.</p>
        </section>
      )}
      {c.h2h && (
        <section className="info-card">
          <h3>Face-à-face</h3>
          <div className="h2h-bar">
            <span className="w" style={{ flexGrow: Math.max(c.h2h.home_wins, 0.2) }}>{c.h2h.home_wins}</span>
            <span className="d" style={{ flexGrow: Math.max(c.h2h.draws, 0.2) }}>{c.h2h.draws}</span>
            <span className="l" style={{ flexGrow: Math.max(c.h2h.away_wins, 0.2) }}>{c.h2h.away_wins}</span>
          </div>
          <p className="muted small">{home} · nuls · {away} — {c.h2h.n} dernier{c.h2h.n > 1 ? "s" : ""} match{c.h2h.n > 1 ? "s" : ""}{c.h2h.avg_goals !== null ? `, ${dash(c.h2h.avg_goals)} buts en moyenne` : ""}.</p>
          <ul className="h2h-list">
            {c.h2h.last.slice(0, 4).map((m, i) => <li key={i}><span className="muted">{m.date}</span> {m.home} <b>{m.score}</b> {m.away}</li>)}
          </ul>
        </section>
      )}
      <section className="info-card">
        <h3>Absents</h3>
        {abs === null ? (
          <p className="muted small">Liste des absents indisponible pour ce match.</p>
        ) : (
          <>
            <h4>{home}</h4>
            {list(abs.home)}
            <h4>{away}</h4>
            {list(abs.away)}
            <p className="muted small">Les titulaires absents comptent le plus. « Titulaire · n » = nombre de titularisations cette saison.</p>
          </>
        )}
      </section>
    </>
  );
}
