import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { errorText, outcomeShort, whenShort } from "../lib/format";
import { useAuth } from "../lib/auth";
import type { Book, Group, ModelStats, Outcome, Prono } from "../lib/types";
import { Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import BetsyTicket from "../components/BetsyTicket";

type Tab = "next" | "stats" | "done";
const pc = (x: number | null | undefined) => (x == null ? "–" : `${Math.round(Number(x) * 100)} %`);
const OUT: Record<Outcome, string> = { "1": "Domicile", X: "Nul", "2": "Extérieur" };
const dayLabel = (iso: string) => {
  const d = new Date(iso).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });
  return d.charAt(0).toUpperCase() + d.slice(1);
};

export default function Pronos() {
  const toast = useToast();
  const { profile } = useAuth();
  const [tab, setTab] = useState<Tab>("next");
  const [next, setNext] = useState<Prono[] | null>(null);
  const [done, setDone] = useState<Prono[] | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [strong, setStrong] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [sheet, setSheet] = useState<"groups" | "ticket" | null>(null);
  const [gid, setGid] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const since = new Date(Date.now() - 3 * 3600000).toISOString(); // un match en cours reste visible
      const [a, b, c, d] = await Promise.all([
        supabase.from("model_predictions").select("*").is("outcome", null).gt("kickoff", since).order("kickoff").limit(200),
        supabase.from("model_predictions").select("*").not("outcome", "is", null).order("settled_at", { ascending: false }).limit(60),
        supabase.rpc("model_stats", { p_days: 365 }),
        supabase.from("model_notes").select("text").order("id", { ascending: false }).limit(1),
      ]);
      if (a.error) throw a.error;
      setNext((a.data ?? []) as Prono[]);
      setDone((b.data ?? []) as Prono[]);
      setStats((c.data ?? null) as ModelStats | null);
      setNotes(d.data?.[0]?.text ?? null);
    } catch (e) {
      toast(errorText(e));
      setNext([]);
      setDone([]);
    }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  async function pickGroup() {
    setSheet("groups");
    if (groups) return;
    const { data } = await supabase.from("group_members").select("groups(id, name, invite_code, created_by, created_at)");
    setGroups(((data ?? []) as any[]).map((r) => r.groups).filter(Boolean));
  }

  const shown = useMemo(() => (next ?? []).filter((p) => !strong || p.confidence === "forte"), [next, strong]);
  const byDay = useMemo(() => {
    const m = new Map<string, Prono[]>();
    for (const p of shown) {
      const k = dayLabel(p.kickoff);
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.entries()];
  }, [shown]);
  const errors = useMemo(() => (done ?? []).filter((p) => !onlyErrors || p.correct === false), [done, onlyErrors]);

  if (next === null || done === null) return <div className="screen"><Loading /></div>;
  return (
    <div className="screen pronos">
      <header className="bar">
        <Link to="/" className="back-crumb" aria-label="Retour à mes groupes"><Icon name="back" size={18} /><span>Groupes</span></Link>
        <h1 className="bar-title"><span className="name">Mes pronos</span></h1>
      </header>
      <div className="tabs-wrap">
        <Segmented value={tab} onChange={setTab} options={[
          { value: "next", label: <>À venir <span className="count">{next.length}</span></> },
          { value: "stats", label: "Bilan" },
          { value: "done", label: <>Résultats <span className="count">{done.length}</span></> },
        ]} />
      </div>

      {tab === "next" && (
        <main className="scroll pad">
          <p className="muted small" style={{ marginBottom: 10 }}>
            Betsy donne ses probabilités avant chaque match, sans regarder les cotes. Chaque prono est figé, puis comparé au résultat réel.
          </p>
          <div className="filters pn-filters">
            <button className={!strong ? "on" : ""} onClick={() => setStrong(false)}>Tous</button>
            <button className={strong ? "on" : ""} onClick={() => setStrong(true)}>Confiance forte</button>
            <button className="pn-ticket" onClick={pickGroup} disabled={next.length < 4}><Icon name="spark" size={15} /> Ticket depuis les pronos</button>
          </div>
          {byDay.length === 0 && (
            <div className="empty small"><p>{next.length === 0 ? "Aucun prono pour l'instant. Betsy en prépare de nouveaux toutes les 2 heures." : "Aucun prono avec une confiance forte pour le moment."}</p></div>
          )}
          {byDay.map(([label, list]) => (
            <section key={label}>
              <h3 className="list-h">{label}</h3>
              <ul className="pn-list">
                {list.map((p) => <PronoCard key={p.event_id} p={p} open={open === p.event_id} onToggle={() => setOpen(open === p.event_id ? null : p.event_id)} />)}
              </ul>
            </section>
          ))}
        </main>
      )}

      {tab === "stats" && <StatsView stats={stats} notes={notes} />}

      {tab === "done" && (
        <main className="scroll pad">
          <div className="filters pn-filters">
            <button className={onlyErrors ? "on" : ""} onClick={() => setOnlyErrors(true)}>Erreurs</button>
            <button className={!onlyErrors ? "on" : ""} onClick={() => setOnlyErrors(false)}>Tous les résultats</button>
          </div>
          {errors.length === 0 && (
            <div className="empty small"><p>{done.length === 0 ? "Aucun match réglé pour l'instant : les premiers résultats arrivent après les matchs." : "Aucune erreur dans les derniers matchs réglés."}</p></div>
          )}
          <ul className="pn-list">
            {errors.map((p) => (
              <li key={p.event_id} className={`pn-card done ${p.correct ? "ok" : "ko"}`}>
                <div className="pn-head">
                  <span>{whenShort(p.kickoff)}{p.league ? ` · ${p.league}` : ""}</span>
                  <b className={`pn-res ${p.correct ? "ok" : "ko"}`}>{p.correct ? "Juste" : "Raté"}</b>
                </div>
                <div className="pn-teams"><span>{p.home}</span><b>{p.ft_home} – {p.ft_away}</b><span>{p.away}</span></div>
                <p className="pn-line">Prono {outcomeShort(p.pick)} ({pc(Math.max(p.p1, p.px, p.p2))}){p.market_pick ? ` · bookmaker : ${outcomeShort(p.market_pick)} ${p.market_correct ? "✓" : "✗"}` : ""}</p>
                {!p.correct && <p className="pn-lesson">{p.lesson ? <><Icon name="spark" size={13} /> {p.lesson}</> : "Leçon en cours de rédaction…"}</p>}
              </li>
            ))}
          </ul>
        </main>
      )}

      {sheet === "groups" && (
        <Sheet title="Dans quel groupe ?" onClose={() => setSheet(null)}>
          {groups === null ? <Loading /> : groups.length === 0 ? <p className="muted">Tu n'as pas encore de groupe.</p> : (
            <div className="mode-choice">
              {groups.map((g) => (
                <button key={g.id} onClick={() => { setGid(g.id); setSheet("ticket"); }}>
                  <span className="grow"><b>{g.name}</b></span><Icon name="chev" size={18} />
                </button>
              ))}
            </div>
          )}
        </Sheet>
      )}
      {sheet === "ticket" && gid && profile && <BetsyTicket groupId={gid} me={profile.id} book={(profile.bookmaker ?? "winamax_fr") as Book} onClose={() => setSheet(null)} />}
    </div>
  );
}

function PronoCard({ p, open, onToggle }: { p: Prono; open: boolean; onToggle: () => void }) {
  const probs: [Outcome, number][] = [["1", p.p1], ["X", p.px], ["2", p.p2]];
  const live = Date.parse(p.kickoff) <= Date.now();
  return (
    <li className="pn-card">
      <button className="pn-main" onClick={onToggle} aria-expanded={open}>
        <div className="pn-head">
          <span>{live ? "En cours" : whenShort(p.kickoff)}{p.league ? ` · ${p.league}` : ""}</span>
          {p.confidence && <span className={`pn-conf ${p.confidence}`}>Confiance {p.confidence}</span>}
        </div>
        <div className="pn-teams"><span>{p.home}</span><i>–</i><span>{p.away}</span></div>
        <div className="pn-bar" role="img" aria-label={`Domicile ${pc(p.p1)}, nul ${pc(p.px)}, extérieur ${pc(p.p2)}`}>
          {probs.map(([o, v]) => (
            <span key={o} className={`seg ${p.pick === o ? "top" : ""}`} style={{ flexGrow: Math.max(v, 0.12) }}><small>{outcomeShort(o)}</small><b>{pc(v)}</b></span>
          ))}
        </div>
        {p.market && <p className="pn-mk">Bookmaker : {outcomeShort(p.market_pick as Outcome)} ({pc(Math.max(p.market.p1, p.market.px, p.market.p2))}){p.market_pick === p.pick ? " · même avis" : " · avis différent"}</p>}
      </button>
      {open && (
        <div className="pn-more">
          <p><b>Prono : {OUT[p.pick]}.</b> {p.analysis.summary}</p>
          {!!p.analysis.reasons?.length && <ul>{p.analysis.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
          {p.analysis.caution && <p className="muted small">À surveiller : {p.analysis.caution}</p>}
        </div>
      )}
    </li>
  );
}

function StatsView({ stats, notes }: { stats: ModelStats | null; notes: string | null }) {
  if (!stats) return <main className="scroll pad"><div className="empty small"><p>Bilan indisponible pour le moment.</p></div></main>;
  const n = stats.settled;
  const better = stats.brier != null && stats.market_brier != null ? Number(stats.brier) < Number(stats.market_brier) : null;
  return (
    <main className="scroll pad">
      <section className="pn-kpis">
        <div><small>Réussite de Betsy</small><b>{pc(stats.accuracy)}</b><em>{n} match{n > 1 ? "s" : ""} réglé{n > 1 ? "s" : ""}</em></div>
        <div><small>Favori du bookmaker</small><b>{pc(stats.market_accuracy)}</b><em>sur {stats.market_n}</em></div>
      </section>
      {n < 10 && <p className="muted small" style={{ margin: "8px 2px" }}>Pour l'instant, trop peu de matchs pour conclure ({n} réglé{n > 1 ? "s" : ""}, {stats.pending} en attente). Le bilan devient parlant à partir d'une trentaine de matchs.</p>}
      {stats.brier != null && stats.market_brier != null && (
        <section className="set-card">
          <h2>Qualité des probabilités</h2>
          <p className="muted small">Score de Brier : plus il est bas, mieux c'est. Betsy {Number(stats.brier).toFixed(3).replace(".", ",")} · bookmaker {Number(stats.market_brier).toFixed(3).replace(".", ",")}. {better ? "Betsy fait mieux que le bookmaker sur cet échantillon." : "Le bookmaker fait mieux pour l'instant."}</p>
        </section>
      )}
      {(stats.by_confidence ?? []).length > 0 && (
        <section className="set-card">
          <h2>Selon la confiance</h2>
          {(stats.by_confidence ?? []).map((c) => <Bar key={c.key} label={`${c.key} (${c.n})`} v={Number(c.acc)} />)}
        </section>
      )}
      {(stats.by_pick ?? []).length > 0 && (
        <section className="set-card">
          <h2>Selon le pronostic</h2>
          {(stats.by_pick ?? []).map((c) => <Bar key={c.key} label={`${OUT[c.key]} (${c.n} pronos)`} v={Number(c.acc)} />)}
          <p className="muted small">Nuls : {stats.draws?.predicted ?? 0} choisis, {stats.draws?.actual ?? 0} réels.</p>
        </section>
      )}
      {(stats.calibration ?? []).length > 0 && (
        <section className="set-card">
          <h2>Probabilité annoncée / réalité</h2>
          {(stats.calibration ?? []).map((c) => <p key={c.bucket} className="pn-cal"><span>{c.bucket}–{c.bucket >= 70 ? 100 : c.bucket + 10} % annoncés</span><b>{pc(c.actual)} réels</b><small>{c.n} matchs</small></p>)}
        </section>
      )}
      {(stats.by_league ?? []).length > 0 && (
        <section className="set-card">
          <h2>Par championnat</h2>
          {(stats.by_league ?? []).map((c) => <Bar key={c.key} label={`${c.key} (${c.n})`} v={Number(c.acc)} />)}
        </section>
      )}
      {notes && (
        <section className="set-card">
          <h2>Ce que Betsy retient</h2>
          <p className="muted small">Ce bilan est renvoyé à Gemini avant chaque nouveau prono, pour corriger ses biais.</p>
          <pre className="pn-notes">{notes}</pre>
        </section>
      )}
    </main>
  );
}

function Bar({ label, v }: { label: string; v: number }) {
  return (
    <div className="pn-barrow">
      <span>{label}</span>
      <i><u style={{ width: `${Math.round(v * 100)}%` }} /></i>
      <b>{pc(v)}</b>
    </div>
  );
}
