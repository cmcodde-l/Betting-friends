import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import { callFn, notify, supabase } from "../lib/supabase";
import { bookName, errorText, fmtOdds, oddOf, outcomeShort, pickLabel, ticketSummary, whenShort } from "../lib/format";
import { useAuth } from "../lib/auth";
import type { Book, Group, MatchEvent, ModelStats, Outcome, Prono, TicketPick } from "../lib/types";
import { Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import { ENGINES, tableOf, useEngine } from "../lib/engine";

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
  const [engine, setEngine] = useEngine();
  const [next, setNext] = useState<Prono[] | null>(null);
  const [done, setDone] = useState<Prono[] | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [strong, setStrong] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [sheet, setSheet] = useState<"groups" | "add" | null>(null);
  const [tickets, setTickets] = useState<AddTarget[] | null>(null);
  const [sel, setSel] = useState<Map<string, Outcome>>(new Map());
  const [evs, setEvs] = useState<Map<string, MatchEvent> | null>(null);
  const [odds, setOdds] = useState<Map<string, MatchEvent["odds"]>>(new Map());
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const nav = useNavigate();
  const book = (profile?.bookmaker ?? "winamax_fr") as Book;

  const load = useCallback(async () => {
    try {
      const since = new Date().toISOString(); // seulement les matchs à venir ; les autres restent en base pour le bilan
      const [a, b, c, d] = await Promise.all([
        supabase.from(tableOf(engine)).select("*").is("outcome", null).gt("kickoff", since).order("kickoff").limit(300),
        supabase.from(tableOf(engine)).select("*").not("outcome", "is", null).order("settled_at", { ascending: false }).limit(60),
        supabase.rpc("model_stats", { p_days: 365, p_engine: engine }),
        engine === "betsy" ? supabase.from("model_notes").select("text").order("id", { ascending: false }).limit(1) : Promise.resolve({ data: null }),
      ]);
      if (a.error) throw a.error;
      const list = (a.data ?? []) as Prono[];
      setNext(list);
      if (list.length) {
        const { data: oe } = await supabase.from("odds_events").select("id, odds").in("id", list.map((p) => p.event_id));
        setOdds(new Map(((oe ?? []) as { id: string; odds: MatchEvent["odds"] }[]).map((x) => [x.id, x.odds])));
      }
      setDone((b.data ?? []) as Prono[]);
      setStats((c.data ?? null) as ModelStats | null);
      setNotes((d.data as { text: string }[] | null)?.[0]?.text ?? null);
    } catch (e) {
      toast(errorText(e));
      setNext([]);
      setDone([]);
    }
  }, [toast, engine]);
  useEffect(() => { setNext(null); setDone(null); setSel(new Map()); setOpen(null); load(); }, [load]);

  const lockable = (p: Prono) => Date.parse(p.kickoff) > Date.now() + 6 * 60000;
  // Un appui sur 1 / N / 2 choisit le match avec ce résultat ; un second appui sur le même résultat le retire
  const choose = (id: string, o: Outcome) => setSel((old) => { const n = new Map(old); n.get(id) === o ? n.delete(id) : n.set(id, o); return n; });
  const chosen = useMemo(() => (next ?? []).filter((p) => sel.has(p.event_id) && lockable(p)), [next, sel]);
  const oddFor = (p: Prono, o: Outcome) => oddOf(odds.get(p.event_id), book, o) ?? p.market?.odds?.[o] ?? null;
  const barTotal = useMemo(() => {
    let t = 1; let missing = 0;
    for (const p of chosen) { const o = oddFor(p, sel.get(p.event_id)!); if (o) t *= o; else missing++; }
    return { t, missing };
  }, [chosen, sel, odds, book]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openTicket(kind: "groups" | "add" = "groups") {
    setSheet(kind);
    setEvs(null);
    if (kind === "add") setTickets(null);
    const [g, e] = await Promise.all([
      groups ? Promise.resolve(null) : supabase.from("group_members").select("groups(id, name, invite_code, created_by, created_at)").eq("user_id", profile?.id ?? ""),
      supabase.from("odds_events").select("id, league, country, commence_time, home_team, away_team, odds").in("id", chosen.map((p) => p.event_id)),
    ]);
    if (g) setGroups(((g.data ?? []) as any[]).map((r) => r.groups).filter(Boolean));
    setEvs(new Map(((e.data ?? []) as MatchEvent[]).map((x) => [x.id, x])));
    if (kind === "add") {
      const ids = (g ? ((g.data ?? []) as any[]).map((r) => r.groups).filter(Boolean) : groups ?? []).map((x: Group) => x.id);
      const { data: ts } = ids.length ? await supabase.from("shared_tickets").select("id, group_id, title, mode, imported, created_by, updated_at, groups(name), shared_picks(*)").in("group_id", ids).order("updated_at", { ascending: false }).limit(60) : { data: [] };
      const now = Date.now();
      setTickets(((ts ?? []) as any[]).filter((t) => !t.imported && (t.mode !== "closed" || t.created_by === profile?.id) && ["empty", "open"].includes(ticketSummary(t.shared_picks, book, now).status))
        .map((t) => ({ id: t.id, group_id: t.group_id, title: t.title, group: t.groups?.name ?? "", picks: t.shared_picks as TicketPick[] })));
    }
  }

  const legs = useMemo(() => chosen.map((p) => {
    const ev = evs?.get(p.event_id);
    const o = sel.get(p.event_id)!;
    return ev ? { p, ev, o, odd: oddOf(ev.odds, book, o) } : null;
  }).filter(Boolean) as { p: Prono; ev: MatchEvent; o: Outcome; odd: number | null }[], [chosen, evs, book, sel]);
  const total = legs.reduce((t, l) => (l.odd ? t * l.odd : t), 1);

  async function createTicket(groupId: string) {
    if (!profile || busy || !legs.length) return;
    setBusy(true);
    const date = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" });
    const title = `${date.charAt(0).toUpperCase()}${date.slice(1)} · Mes pronos`;
    const { data: t, error } = await supabase.from("shared_tickets").insert({ group_id: groupId, created_by: profile.id, title, mode: "open" }).select("id").single();
    if (error) { setBusy(false); return toast(errorText(error)); }
    const rows = legs.map(({ o, ev }) => ({
      ticket_id: t.id, event_id: ev.id, home: ev.home_team, away: ev.away_team, league: ev.league, country: ev.country,
      kickoff: ev.commence_time, odds: ev.odds, pick: o, market: "1x2", result: "pending", added_by: profile.id,
    }));
    const { error: e2 } = await supabase.from("shared_picks").insert(rows);
    if (e2) {
      await supabase.from("shared_tickets").delete().eq("id", t.id);
      setBusy(false);
      return toast(errorText(e2));
    }
    notify("shared_ticket", t.id);
    toast("Ticket créé : tu peux encore le modifier");
    nav(`/g/${groupId}/t/${t.id}`);
  }

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (engine !== "betsy") {
        const { data, error } = await supabase.rpc(engine === "elo" || engine === "value" ? "elo_refresh" : "poisson_refresh");
        if (error) throw error;
        const r = data as { created?: number; learned?: number };
        toast(r.created ? `${r.created} nouveau${r.created > 1 ? "x" : ""} prono${r.created > 1 ? "s" : ""}` : r.learned ? `${r.learned} résultat${r.learned > 1 ? "s" : ""} appris` : "Rien de nouveau pour l'instant");
        await load();
        return;
      }
      const r = await callFn<{ created?: number; throttled?: boolean; skipped?: string }>("model-run", { method: "POST", body: {} });
      if (r.throttled) toast("Betsy vient de faire le point : réessaie dans quelques minutes.");
      else if (r.skipped) toast("Analyse indisponible pour le moment.");
      else toast(r.created ? `${r.created} nouveau${r.created > 1 ? "x" : ""} prono${r.created > 1 ? "s" : ""}` : "Rien de nouveau pour l'instant");
      await load();
    } catch (e) { toast(errorText(e)); }
    finally { setRefreshing(false); }
  }

  async function addToTicket(target: AddTarget) {
    if (!profile || busy) return;
    const have = new Set(target.picks.map((x) => x.event_id));
    const rows = legs.filter((l) => !have.has(l.ev.id)).map(({ o, ev }) => ({
      ticket_id: target.id, event_id: ev.id, home: ev.home_team, away: ev.away_team, league: ev.league, country: ev.country,
      kickoff: ev.commence_time, odds: ev.odds, pick: o, market: "1x2", result: "pending", added_by: profile.id,
    }));
    if (!rows.length) return toast("Ces matchs sont déjà dans ce ticket");
    setBusy(true);
    const { error } = await supabase.from("shared_picks").insert(rows);
    setBusy(false);
    if (error) return toast(errorText(error));
    const skipped = legs.length - rows.length;
    toast(`${rows.length} match${rows.length > 1 ? "s" : ""} ajouté${rows.length > 1 ? "s" : ""}${skipped ? ` · ${skipped} déjà présent${skipped > 1 ? "s" : ""}` : ""}`);
    nav(`/g/${target.group_id}/t/${target.id}`);
  }

  const shown = useMemo(() => (next ?? []).filter((p) => Date.parse(p.kickoff) > Date.now() && (!strong || p.confidence === "forte")), [next, strong]);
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
      <div className="engine-pick" role="radiogroup" aria-label="Modèle de pronostic">
        {ENGINES.map((e) => (
          <button key={e.value} role="radio" aria-checked={engine === e.value} className={engine === e.value ? "on" : ""} onClick={() => setEngine(e.value)}>{e.label}</button>
        ))}
      </div>
      <p className="muted small engine-hint">{ENGINES.find((e) => e.value === engine)!.hint}</p>
      <div className="tabs-wrap">
        <Segmented value={tab} onChange={setTab} options={[
          { value: "next", label: <>À venir <span className="count">{next.filter((p) => Date.parse(p.kickoff) > Date.now()).length}</span></> },
          { value: "stats", label: "Bilan" },
          { value: "done", label: <>Résultats <span className="count">{done.length}</span></> },
        ]} />
      </div>

      {tab === "next" && (
        <main className="scroll pad">
          <p className="muted small" style={{ marginBottom: 10 }}>
            Touche le résultat (1, N ou 2) des matchs qui t'intéressent, puis crée un ticket ou ajoute-les à un ticket existant. Chaque prono est figé avant le match, puis comparé au résultat réel.
          </p>
          <div className="filters pn-filters">
            <button className={!strong ? "on" : ""} onClick={() => setStrong(false)}>Tous</button>
            <button className={strong ? "on" : ""} onClick={() => setStrong(true)}>Confiance forte</button>
            <button className="pn-refresh" onClick={refresh} disabled={refreshing}>{refreshing ? "Analyse en cours…" : "Actualiser"}</button>
          </div>
          {byDay.length === 0 && (
            <div className="empty small"><p>{!next.some((p) => Date.parse(p.kickoff) > Date.now()) ? "Aucun prono pour l'instant. Les nouveaux arrivent toutes les 2 heures (30 min pour Elo)." : "Aucun prono avec une confiance forte pour le moment."}</p></div>
          )}
          {byDay.map(([label, list]) => (
            <section key={label}>
              <h3 className="list-h">{label}</h3>
              <ul className="pn-list">
                {list.map((p) => <PronoCard key={p.event_id} engine={engine} p={p} open={open === p.event_id} onToggle={() => setOpen(open === p.event_id ? null : p.event_id)} selected={lockable(p) ? sel.get(p.event_id) : undefined} odds={odds.get(p.event_id)} book={book} canCheck={lockable(p)} onChoose={(o) => choose(p.event_id, o)} />)}
              </ul>
            </section>
          ))}
        </main>
      )}
      {tab === "next" && chosen.length > 0 && (
        <div className="pn-bar-cta">
          <p className="pn-sum"><span>{chosen.length} match{chosen.length > 1 ? "s" : ""}</span><b>{barTotal.missing ? "cote incomplète" : `cote ${fmtOdds(barTotal.t)}`}</b></p>
          <div className="pn-cta-row">
            <button className="btn primary big" onClick={() => openTicket("groups")}><Icon name="spark" /> Nouveau ticket</button>
            <button className="btn big" onClick={() => openTicket("add")}>Ajouter à un ticket</button>
          </div>
        </div>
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
                <p className="pn-line">Prono {outcomeShort(p.pick)} ({pc(p.pick === "1" ? p.p1 : p.pick === "X" ? p.px : p.p2)}){p.market_pick ? ` · bookmaker : ${outcomeShort(p.market_pick)} ${p.market_correct ? "✓" : "✗"}` : ""}</p>
                {!p.correct && engine === "betsy" && <p className="pn-lesson">{p.lesson ? <><Icon name="spark" size={13} /> {p.lesson}</> : "Leçon en cours de rédaction…"}</p>}
              </li>
            ))}
          </ul>
        </main>
      )}

      {sheet === "add" && (
        <Sheet title="Ajouter à un ticket" onClose={() => !busy && setSheet(null)}>
          {evs === null || tickets === null ? <Loading /> : (
            <>
              <p className="muted small" style={{ margin: "0 0 10px" }}>
                {legs.length} match{legs.length > 1 ? "s" : ""} · cote <b>{fmtOdds(total)}</b> chez {bookName(book)}. Seuls les tickets pas encore commencés sont proposés.
              </p>
              {tickets.length === 0 ? <p className="muted">Aucun ticket ouvert dans tes groupes. Crée-en un nouveau.</p> : (
                <div className="mode-choice">
                  {tickets.map((t) => {
                    const dup = legs.filter((l) => t.picks.some((x) => x.event_id === l.ev.id)).length;
                    return (
                      <button key={t.id} disabled={busy} onClick={() => addToTicket(t)}>
                        <span className="grow">
                          <b>{t.title}</b>
                          <small className="muted" style={{ display: "block" }}>{t.group} · {t.picks.length} match{t.picks.length > 1 ? "s" : ""}{dup ? ` · ${dup} déjà dedans` : ""}</small>
                        </span>
                        <Icon name="chev" size={18} />
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </Sheet>
      )}

      {sheet === "groups" && (
        <Sheet title="Créer un ticket" onClose={() => !busy && setSheet(null)}>
          {evs === null || groups === null ? <Loading /> : (
            <>
              <ul className="imp-list">
                {legs.map(({ p, ev, o, odd }) => (
                  <li key={p.event_id} className="imp-row">
                    <div className="imp-line">
                      <span className="grow">
                        <b>{ev.home_team} – {ev.away_team}</b>
                        <small className="muted">{pickLabel({ pick: o, home: ev.home_team, away: ev.away_team })} ({outcomeShort(o)}) · {whenShort(ev.commence_time)}</small>
                      </span>
                      <span className="imp-odds">{fmtOdds(odd)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="muted small" style={{ margin: "8px 0 12px" }}>
                {legs.length} match{legs.length > 1 ? "s" : ""} · cote totale <b>{fmtOdds(total)}</b> chez {bookName(book)}.
              </p>
              <h3 className="list-h" style={{ margin: "0 0 8px" }}>Dans quel groupe ?</h3>
              {groups.length === 0 ? <p className="muted">Tu n'as pas encore de groupe.</p> : (
                <div className="mode-choice">
                  {groups.map((g) => (
                    <button key={g.id} disabled={busy} onClick={() => createTicket(g.id)}>
                      <span className="grow"><b>{g.name}</b></span><Icon name="chev" size={18} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}

type AddTarget = { id: string; group_id: string; title: string; group: string; picks: TicketPick[] };
function PronoCard({ p, open, onToggle, selected, canCheck, onChoose, odds, book, engine }: { engine: string; odds?: MatchEvent["odds"]; book: Book; p: Prono; open: boolean; onToggle: () => void; selected?: Outcome; canCheck: boolean; onChoose: (o: Outcome) => void }) {
  const checked = !!selected;
  const probs: [Outcome, number][] = [["1", p.p1], ["X", p.px], ["2", p.p2]];
  const live = Date.parse(p.kickoff) <= Date.now();
  return (
    <li className={`pn-card pn-sel ${checked ? "on" : ""}`}>
      <button className="pn-check" onClick={() => onChoose(selected ?? p.pick)} disabled={!canCheck} aria-pressed={checked} aria-label={checked ? "Retirer du ticket" : "Ajouter au ticket"}>
        <i>{checked && <Icon name="check" size={16} />}</i>
      </button>
      <div className="pn-body">
      <button className="pn-main" onClick={onToggle} aria-expanded={open}>
        <div className="pn-head">
          <span>{live ? "En cours" : whenShort(p.kickoff)}{p.league ? ` · ${p.league}` : ""}</span>
          {p.confidence && <span className={`pn-conf ${p.confidence}`}>Confiance {p.confidence}</span>}
        </div>
        <div className="pn-teams"><span>{p.home}</span><i>–</i><span>{p.away}</span></div>
      </button>
      <div className="pn-bar">
        {probs.map(([o, v]) => (
          <button key={o} type="button" disabled={!canCheck} aria-pressed={selected === o} aria-label={`${OUT[o]} ${pc(v)}${selected === o ? ", choisi" : ""}`} className={`seg ${p.pick === o ? "top" : ""} ${selected === o ? "pick" : ""}`} style={{ flexGrow: Math.max(v, 0.12) }} onClick={() => onChoose(o)}><small>{outcomeShort(o)}{(oddOf(odds, book, o) ?? p.market?.odds?.[o]) ? ` · ${fmtOdds(oddOf(odds, book, o) ?? p.market?.odds?.[o])}` : ""}</small><b>{pc(v)}</b></button>
        ))}
      </div>
      <button className="pn-main pn-mkline" onClick={onToggle} tabIndex={-1} aria-hidden="true">
        {p.market && <p className="pn-mk">Bookmaker : {outcomeShort(p.market_pick as Outcome)} ({pc(Math.max(p.market.p1, p.market.px, p.market.p2))}){p.market_pick === p.pick ? " · même avis" : " · avis différent"}</p>}
      </button>
      {open && (
        <div className="pn-more">
          <p><b>Prono : {OUT[p.pick]}.</b> {p.analysis.summary}</p>
          {!!p.analysis.reasons?.length && <ul>{p.analysis.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
          {p.analysis.caution && <p className="muted small">À surveiller : {p.analysis.caution}</p>}
          <Detail p={p} engine={engine} />
          {p.g1 != null && <p className="muted small">Avis brut de Gemini : {outcomeShort("1")} {pc(p.g1)} · {outcomeShort("X")} {pc(p.gx)} · {outcomeShort("2")} {pc(p.g2)}. Le prono affiché le mélange avec le marché{p.calib?.league ? " et corrige le biais du championnat" : ""}.</p>}
        </div>
      )}
      </div>
    </li>
  );
}

type DetailData = { intro?: string; main?: { bet: string; why: string }; facts?: { title: string; text: string }[]; score?: { text: string; why?: string }; found?: boolean };
function Detail({ p, engine }: { p: Prono; engine: string }) {
  const toast = useToast();
  const [d, setD] = useState<{ data: DetailData; grounded: boolean } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let off = false;
    supabase.from("prono_details").select("data, grounded").eq("event_id", p.event_id).maybeSingle().then(({ data }) => { if (!off) setD((data as any) ?? null); });
    return () => { off = true; };
  }, [p.event_id]);
  async function go() {
    setBusy(true);
    try { setD(await callFn("prono-detail", { body: { event_id: p.event_id } })); } catch (e) { toast(errorText(e)); }
    setBusy(false);
  }
  if (d === undefined) return null;
  const note = engine !== "betsy" ? <p className="muted small" style={{ margin: "4px 0 6px" }}>Avis de Betsy IA, indépendant de ce modèle : ils peuvent se contredire.</p> : null;
  if (!d) return <>{note}<button className="btn ghost block" style={{ margin: "6px 0 10px" }} onClick={go} disabled={busy}><Icon name="spark" size={16} /> {busy ? "Betsy cherche les infos…" : engine !== "betsy" ? "Avis détaillé de Betsy IA" : "Analyse détaillée"}</button></>;
  const x = d.data;
  return (
    <div className="pn-detail">
      {note}
      {x.intro && <p><b>{x.intro}</b></p>}
      {x.main && <><h4>Pronostic principal</h4><p><b>{x.main.bet}.</b> {x.main.why}</p></>}
      {!!x.facts?.length && <><h4>À retenir</h4><ul>{x.facts.map((e, i) => <li key={i}><b>{e.title}</b> : {e.text}</li>)}</ul></>}
      {x.score && <><h4>Score envisagé</h4><p><b>{x.score.text}</b>{x.score.why ? ` · ${x.score.why}` : ""}</p></>}
      {(!d.grounded || x.found === false) && <p className="muted small">Peu de données fiables trouvées : analyse prudente, à prendre avec recul.</p>}
    </div>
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
          <p className="muted small">Score de Brier : plus il est bas, mieux c'est. Betsy {Number(stats.brier).toFixed(3).replace(".", ",")}{stats.brier_g != null ? ` (Gemini seul ${Number(stats.brier_g).toFixed(3).replace(".", ",")})` : ""} · bookmaker {Number(stats.market_brier).toFixed(3).replace(".", ",")}. {better ? "Betsy fait mieux que le bookmaker sur cet échantillon." : "Le bookmaker fait mieux pour l'instant."}</p>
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
