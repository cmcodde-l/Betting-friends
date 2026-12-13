import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { callFn, supabase } from "../lib/supabase";
import { useUserId } from "../lib/auth";
import type { Collective, DraftSelection, Fixture, Market } from "../lib/types";
import { countdown, errorText, fmtKickoff, fmtOdds, liveText } from "../lib/format";
import { Empty, FormChips, Loading, Sheet, TopBar, useToast } from "../components/ui";
import { proposeSelection } from "./CollectivePage";
import { useGroup } from "./GroupLayout";

type Suggestion = {
  title: string;
  market: Market;
  pick: string;
  line?: number;
  probability: number | null;
  fair_odds: number | null;
  reasons: string[];
  cautions: string[];
};

export default function MatchPage() {
  const { fid } = useParams();
  const { group } = useGroup();
  const [data, setData] = useState<{ fixture: Fixture; insights: any } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proposing, setProposing] = useState<Suggestion | null>(null);

  useEffect(() => {
    callFn("match-insights", { query: { fixture: fid } })
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [fid]);

  if (error) return <><TopBar title="Analyse" back={`/g/${group.id}/analyses`} /><main className="content"><div className="error">{error}</div></main></>;
  if (!data) return <><TopBar title="Analyse" back={`/g/${group.id}/analyses`} /><Loading /><p className="center muted small">Je rassemble forme, absents et calendrier…</p></>;

  const { fixture: f, insights: d } = data;
  const p = d.percent ?? {};
  const live = liveText(f);
  const homeInj = (d.injuries ?? []).filter((i: any) => i.team_id === f.home_id);
  const awayInj = (d.injuries ?? []).filter((i: any) => i.team_id === f.away_id);

  return (
    <>
      <TopBar title={`${f.home_name} - ${f.away_name}`} sub={`${d.league ?? f.league_name ?? ""} · ${fmtKickoff(f.kickoff)}`} back={`/g/${group.id}/analyses`} />
      <main className="content">
        <div className="card match-hero">
          <div>
            {f.home_logo && <img src={f.home_logo} alt="" />}
            <b>{f.home_name}</b>
            <div style={{ marginTop: 6 }}><FormChips form={d.home?.form} /></div>
          </div>
          <div className="mid">{live ?? new Date(f.kickoff).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}</div>
          <div>
            {f.away_logo && <img src={f.away_logo} alt="" />}
            <b>{f.away_name}</b>
            <div style={{ marginTop: 6 }}><FormChips form={d.away?.form} /></div>
          </div>
        </div>

        {p.home !== null && p.home !== undefined && (
          <>
            <h2 className="section-title">Probabilités estimées</h2>
            <div className="prob">
              <div className="h" style={{ width: `${p.home * 100}%` }}>{Math.round(p.home * 100)} %<small>cote juste {fmtOdds(1 / p.home)}</small></div>
              <div className="d" style={{ width: `${p.draw * 100}%` }}>{Math.round(p.draw * 100)} %<small>nul</small></div>
              <div className="a" style={{ width: `${p.away * 100}%` }}>{Math.round(p.away * 100)} %<small>cote juste {fmtOdds(1 / p.away)}</small></div>
            </div>
            <p className="tiny faint">« Cote juste » = 1 ÷ probabilité. Si ton bookmaker propose plus, le pari a de la valeur selon le modèle.</p>
          </>
        )}

        {d.analyst && (
          <>
            <h2 className="section-title">Le mot de l'analyste</h2>
            <div className="analyst">{d.analyst}</div>
          </>
        )}

        <h2 className="section-title">Idées de paris</h2>
        {(d.suggestions ?? []).length === 0 ? (
          <p className="muted small">Pas d'angle clair sur ce match. Parfois, le meilleur pari, c'est de passer son tour.</p>
        ) : (
          (d.suggestions as Suggestion[]).map((s, i) => (
            <div key={i} className="sugg">
              <div className="row">
                <h4 className="grow">{s.title}</h4>
                {s.probability !== null && <span className="num" style={{ fontSize: 20, fontWeight: 700 }}>{Math.round(s.probability * 100)} %</span>}
              </div>
              {s.fair_odds && <span className="fair">Intéressant à partir de {fmtOdds(s.fair_odds * 1.05)}</span>}
              <ul>
                {s.reasons.map((r, j) => <li key={`r${j}`} className="ok">{r}</li>)}
                {s.cautions.map((r, j) => <li key={`c${j}`} className="warn">{r}</li>)}
              </ul>
              <button className="btn small ghost" style={{ marginTop: 10 }} onClick={() => setProposing(s)}>🤝 Proposer dans un collectif</button>
            </div>
          ))
        )}
        {d.advice && <p className="small muted">Conseil du modèle : {d.advice}</p>}

        <h2 className="section-title">Absents</h2>
        {homeInj.length + awayInj.length === 0 ? (
          <p className="small muted">Aucun absent signalé.</p>
        ) : (
          <div className="card">
            {[[f.home_name, homeInj], [f.away_name, awayInj]].map(([team, list]: any) =>
              list.length ? (
                <div key={team} style={{ marginBottom: 8 }}>
                  <b>{team}</b>
                  {list.map((i: any, k: number) => (
                    <div key={k} className="small">
                      {i.type === "Missing Fixture" ? "❌" : "❓"} {i.player} <span className="muted">· {i.reason ?? (i.type === "Missing Fixture" ? "absent" : "incertain")}</span>
                    </div>
                  ))}
                </div>
              ) : null,
            )}
          </div>
        )}

        <h2 className="section-title">Calendrier</h2>
        <div className="card small">
          {[[f.home_name, d.schedule?.home], [f.away_name, d.schedule?.away]].map(([team, s]: any) => (
            <div key={team} style={{ padding: "4px 0" }}>
              <b>{team}</b> : {s ? (
                <>
                  rejoue {fmtKickoff(s.date)} contre {s.opponent} ({s.competition}) —{" "}
                  <span style={{ color: s.days_after <= 4 ? "var(--amber)" : "var(--muted)" }}>{s.days_after} jours après{s.days_after <= 4 ? " ⚠️ rotation possible" : ""}</span>
                </>
              ) : <span className="muted">prochain match inconnu</span>}
            </div>
          ))}
        </div>

        {(d.lineups ?? []).length > 0 && (
          <>
            <h2 className="section-title">Compos officielles</h2>
            {d.lineups.map((l: any) => (
              <div key={l.team} className="card small" style={{ marginBottom: 8 }}>
                <b>{l.team}</b> <span className="muted">({l.formation})</span>
                <div className="muted" style={{ marginTop: 4 }}>{l.start.map((p: any) => p.name).join(", ")}</div>
              </div>
            ))}
          </>
        )}

        {(d.h2h ?? []).length > 0 && (
          <>
            <h2 className="section-title">Confrontations directes</h2>
            <div className="card small">
              {d.h2h.map((h: any, i: number) => (
                <div key={i} className="row" style={{ padding: "3px 0" }}>
                  <span className="muted" style={{ width: 70 }}>{new Date(h.date).toLocaleDateString("fr-FR", { month: "short", year: "2-digit" })}</span>
                  <span className="grow">{h.home} <b>{h.score}</b> {h.away}</span>
                </div>
              ))}
            </div>
          </>
        )}
        <p className="footer-note">Analyse indicative fondée sur des statistiques : aucun pari n'est sûr. Ne mise que ce que tu peux perdre.</p>
      </main>
      {proposing && <ProposeToCollective fixture={f} s={proposing} onClose={() => setProposing(null)} />}
    </>
  );
}

function ProposeToCollective({ fixture, s, onClose }: { fixture: Fixture; s: Suggestion; onClose: () => void }) {
  const { group } = useGroup();
  const me = useUserId();
  const toast = useToast();
  const [cols, setCols] = useState<Collective[] | null>(null);
  useEffect(() => {
    supabase
      .from("collective_tickets")
      .select("*")
      .eq("group_id", group.id)
      .eq("status", "open")
      .gt("deadline", new Date().toISOString())
      .then(({ data }) => setCols((data ?? []) as Collective[]));
  }, [group.id]);

  async function propose(c: Collective) {
    const d: DraftSelection = {
      key: "s",
      sport: "football",
      competition: fixture.league_name,
      event_label: `${fixture.home_name} - ${fixture.away_name}`,
      fixture,
      market: s.market,
      pick: s.pick,
      line: s.line ?? null,
      label: s.title.replace(/ \(double chance\)$/, ""),
      odds: null,
    };
    const { error } = await proposeSelection(c.id, me, d);
    if (error) return toast(errorText(error));
    toast("Proposé ! Pense à ajouter la cote de ton bookmaker dans le chat 😉");
    onClose();
  }

  return (
    <Sheet title="Proposer dans…" onClose={onClose}>
      {cols === null ? <Loading /> : cols.length === 0 ? (
        <Empty icon="🤝" title="Aucun collectif ouvert"><p>Lance-en un depuis l'onglet Collectif.</p></Empty>
      ) : (
        cols.map((c) => (
          <button key={c.id} className="list-item" onClick={() => propose(c)}>
            <div className="avatar">🗳️</div>
            <div className="grow">
              <b>{c.title}</b>
              <span className="small muted">verrouillage dans {countdown(c.deadline)}</span>
            </div>
          </button>
        ))
      )}
    </Sheet>
  );
}
