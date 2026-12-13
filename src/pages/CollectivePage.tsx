import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { loadTicket, useRealtime } from "../lib/data";
import { supabase } from "../lib/supabase";
import { useUserId } from "../lib/auth";
import type { Collective, DraftSelection, Proposal, Ticket } from "../lib/types";
import { countdown, errorText, fmtKickoff, fmtOdds, totalsByBook } from "../lib/format";
import TicketCard from "../components/TicketCard";
import Chat from "../components/Chat";
import SelectionEditor, { newDraft } from "../components/SelectionEditor";
import OddsPicker from "../components/OddsPicker";
import { BookOdds } from "../components/TicketCard";
import { Loading, Sheet, TopBar, useToast } from "../components/ui";
import { PlaySheet } from "./TicketPage";
import { useGroup } from "./GroupLayout";

export async function proposeSelection(collectiveId: string, userId: string, d: DraftSelection) {
  return supabase.from("collective_proposals").insert({
    collective_id: collectiveId,
    user_id: userId,
    sport: "football",
    competition: d.competition ?? d.fixture?.league_name ?? null,
    event_label: (d.fixture ? `${d.fixture.home_name} - ${d.fixture.away_name}` : d.event_label).slice(0, 120),
    fixture_id: d.fixture?.id ?? null,
    kickoff: d.fixture?.kickoff ?? d.kickoff ?? null,
    odds_by_book: d.odds_by_book ?? null,
    odds_event_id: d.odds_event_id ?? null,
    market: d.market,
    pick: d.market === "other" ? null : d.pick,
    line: d.market === "over_under" ? d.line : null,
    label: d.label.trim().slice(0, 120),
    odds: d.odds,
  });
}

export default function CollectivePage() {
  const { cid } = useParams();
  const { group, names } = useGroup();
  const me = useUserId();
  const toast = useToast();
  const [c, setC] = useState<Collective | null>(null);
  const [props, setProps] = useState<Proposal[]>([]);
  const [votes, setVotes] = useState<{ proposal_id: string; user_id: string }[]>([]);
  const [master, setMaster] = useState<Ticket | null>(null);
  const [myCopy, setMyCopy] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    const { data } = await supabase.from("collective_tickets").select("*").eq("id", cid!).maybeSingle();
    setC(data as Collective | null);
    const { data: p } = await supabase.from("collective_proposals").select("*").eq("collective_id", cid!).order("created_at");
    setProps((p ?? []) as Proposal[]);
    const ids = (p ?? []).map((x) => x.id);
    if (ids.length) {
      const { data: v } = await supabase.from("collective_votes").select("*").in("proposal_id", ids);
      setVotes(v ?? []);
    } else setVotes([]);
    if (data?.master_ticket_id) {
      setMaster(await loadTicket(data.master_ticket_id));
      const { data: copy } = await supabase.from("tickets").select("id").eq("copied_from", data.master_ticket_id).eq("user_id", me).maybeSingle();
      setMyCopy(copy?.id ?? null);
    }
  }, [cid, me]);

  useEffect(() => {
    load();
    const i = window.setInterval(() => tick((n) => n + 1), 30000);
    return () => window.clearInterval(i);
  }, [load]);
  useRealtime(
    `col-${cid}`,
    [
      { table: "collective_tickets", filter: `id=eq.${cid}` },
      { table: "collective_proposals", filter: `collective_id=eq.${cid}` },
      { table: "collective_votes" },
      { table: "tickets", filter: `collective_id=eq.${cid}` },
      { table: "selections" },
    ],
    load,
  );

  if (!c) return <Loading />;
  const open = c.status === "open" && new Date(c.deadline).getTime() > Date.now();
  const creator = c.created_by === me;
  const nVotes = (id: string) => votes.filter((v) => v.proposal_id === id).length;
  const sorted = [...props].sort((a, b) => nVotes(b.id) - nVotes(a.id) || a.created_at.localeCompare(b.created_at));
  const myProps = props.filter((p) => p.user_id === me);

  async function toggleVote(p: Proposal) {
    const has = votes.some((v) => v.proposal_id === p.id && v.user_id === me);
    const { error } = has
      ? await supabase.from("collective_votes").delete().match({ proposal_id: p.id, user_id: me })
      : await supabase.from("collective_votes").insert({ proposal_id: p.id, user_id: me });
    if (error) toast(errorText(error));
    load();
  }

  async function removeProposal(p: Proposal) {
    const { error } = await supabase.from("collective_proposals").delete().eq("id", p.id);
    if (error) toast(errorText(error));
    load();
  }

  async function lock() {
    if (!confirm("Verrouiller maintenant ? Plus personne ne pourra proposer ni voter.")) return;
    const { error } = await supabase.rpc("lock_collective", { p_id: c!.id });
    if (error) return toast(errorText(error));
    load();
  }

  return (
    <>
      <TopBar title={c.title} sub={open ? `Verrouillage dans ${countdown(c.deadline)}` : "Verrouillé"} back={`/g/${group.id}/collectif`} />
      <main className="content" style={{ paddingBottom: 20 }}>
        {open ? (
          <>
            <p className="note">
              {c.mode === "vote"
                ? <>Proposez vos sélections et votez : les <b>{c.max_selections}</b> plus votées formeront le ticket.</>
                : <>Chacun met <b>une</b> sélection : toutes formeront le ticket.</>}
              {" "}Heure limite : <b>{new Date(c.deadline).toLocaleString("fr-FR", { weekday: "long", hour: "2-digit", minute: "2-digit" })}</b>.
            </p>
            {(c.mode === "vote" || myProps.length === 0) && (
              <button className="btn primary block" style={{ margin: "12px 0" }} onClick={() => setProposing(true)}>+ Proposer une sélection</button>
            )}
            <h2 className="section-title">Propositions <span className="count">{props.length}</span></h2>
            {sorted.length === 0 && <p className="muted">Personne n'a encore proposé. Lance-toi !</p>}
            {sorted.map((p, i) => {
              const voted = votes.some((v) => v.proposal_id === p.id && v.user_id === me);
              const inTop = c.mode === "one_each" || i < c.max_selections;
              return (
                <div key={p.id} className="card" style={{ marginBottom: 8, borderColor: inTop ? "rgba(198,255,61,.35)" : undefined }}>
                  <div className="row">
                    <div className="grow">
                      <b>{p.label}</b>
                      <div className="small muted">{p.event_label}{p.kickoff ? ` · ${fmtKickoff(p.kickoff)}` : ""}</div>
                      <BookOdds odds={p.odds_by_book} />
                      <div className="tiny" style={{ color: "var(--lime)" }}>proposé par {names.get(p.user_id)?.name ?? "?"}</div>
                    </div>
                    <div className="num" style={{ fontSize: 20, fontWeight: 700 }}>{fmtOdds(p.odds)}</div>
                  </div>
                  <div className="row" style={{ marginTop: 8 }}>
                    {c.mode === "vote" && (
                      <button className={`react ${voted ? "on" : ""}`} onClick={() => toggleVote(p)}>
                        🗳️ <b>{nVotes(p.id)}</b>
                      </button>
                    )}
                    <span className="spacer" />
                    {p.user_id === me && <button className="btn small ghost" onClick={() => removeProposal(p)}>Retirer</button>}
                  </div>
                </div>
              );
            })}
            {creator && props.length > 0 && (
              <button className="btn ghost block" style={{ marginTop: 10 }} onClick={lock}>🔒 Verrouiller maintenant</button>
            )}
          </>
        ) : master ? (
          <>
            <TicketCard ticket={master} names={names} onChanged={load} link={false} collectiveTitle={c.title} />
            {Object.keys(totalsByBook(master.selections ?? [])).length > 0 && (
              <p className="small muted" style={{ marginTop: -6 }}>Joue-le là où la cote totale est la meilleure.</p>
            )}
            {myCopy ? (
              <Link to={`/g/${group.id}/t/${myCopy}`} className="btn block">✓ Tu l'as joué · voir ma copie</Link>
            ) : master.status === "pending" ? (
              <button className="btn primary block" onClick={() => setPlaying(true)}>🎟️ Je l'ai joué</button>
            ) : null}
          </>
        ) : c.status === "open" ? (
          <p className="note">L'heure limite est passée : le ticket se verrouille dans la minute.</p>
        ) : (
          <p className="note">Ce collectif a été verrouillé sans sélection.</p>
        )}

        <h2 className="section-title">Le chat du collectif</h2>
        <Chat thread={{ collective_id: c.id }} names={names} />
      </main>
      {proposing && <ProposeSheet collective={c} onClose={() => setProposing(false)} onDone={() => { setProposing(false); load(); }} />}
      {playing && master && <PlaySheet ticket={master} bookTotals={totalsByBook(master.selections ?? [])} onClose={() => setPlaying(false)} onDone={() => { setPlaying(false); load(); }} />}
    </>
  );
}

function ProposeSheet({ collective, onClose, onDone }: { collective: Collective; onClose: () => void; onDone: () => void }) {
  const me = useUserId();
  const toast = useToast();
  const [tab, setTab] = useState<"odds" | "free">("odds");
  const [picked, setPicked] = useState<DraftSelection | null>(null);
  const [d, setD] = useState<DraftSelection>(newDraft());
  const [busy, setBusy] = useState(false);
  const football = sessionStorage.getItem("app-pari:foot") !== "0";

  async function submit(sel: DraftSelection) {
    if (!sel.label.trim() || (!sel.event_label.trim() && !sel.fixture)) return toast("Indique le match et le pari");
    if (sel.market !== "other" && !sel.pick) return toast("Choisis ton pronostic");
    setBusy(true);
    const { error } = await proposeSelection(collective.id, me, sel);
    setBusy(false);
    if (error) return toast(errorText(error));
    onDone();
  }

  return (
    <Sheet title="Ma proposition" onClose={onClose}>
      {picked ? (
        <div className="stack">
          <div className="card">
            <b style={{ fontSize: 17 }}>{picked.label}</b>
            <div className="small muted">{picked.event_label}{picked.kickoff ? ` · ${fmtKickoff(picked.kickoff)}` : ""}</div>
            <div style={{ marginTop: 6 }}><BookOdds odds={picked.odds_by_book} /></div>
            {!picked.fixture && <p className="tiny faint" style={{ margin: "6px 0 0" }}>Pas encore relié au suivi en direct : il faudra peut-être le clôturer à la main.</p>}
          </div>
          <button className="btn primary block" disabled={busy} onClick={() => submit(picked)}>Proposer cette sélection</button>
          <button className="btn ghost block" onClick={() => setPicked(null)}>Choisir autre chose</button>
        </div>
      ) : (
        <>
          <div className="tabs">
            <button className={tab === "odds" ? "on" : ""} onClick={() => setTab("odds")}>Matchs et cotes</button>
            <button className={tab === "free" ? "on" : ""} onClick={() => setTab("free")}>Saisie libre</button>
          </div>
          {tab === "odds" ? (
            <OddsPicker onPick={setPicked} />
          ) : (
            <>
              <SelectionEditor index={0} value={d} onChange={setD} footballData={football} />
              <button className="btn primary block" disabled={busy} onClick={() => submit(d)}>Proposer</button>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
