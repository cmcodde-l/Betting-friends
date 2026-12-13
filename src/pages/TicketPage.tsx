import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { loadTicket, useRealtime } from "../lib/data";
import { supabase } from "../lib/supabase";
import { useUserId } from "../lib/auth";
import type { Selection, Ticket } from "../lib/types";
import { BOOKS, errorText, fmtEuros, fmtOdds, isLive, ticketOutcome } from "../lib/format";
import TicketCard from "../components/TicketCard";
import Chat from "../components/Chat";
import { DecimalInput } from "../components/SelectionEditor";
import { Loading, Sheet, Switch, TopBar, useToast } from "../components/ui";
import { useGroup } from "./GroupLayout";

const manual = (s: Selection) => s.status === "pending" && (s.market === "other" || !s.fixture_id || s.sport !== "football");

export default function TicketPage() {
  const { tid } = useParams();
  const { group, names } = useGroup();
  const me = useUserId();
  const nav = useNavigate();
  const toast = useToast();
  const [t, setT] = useState<Ticket | null | undefined>(undefined);
  const [myCopy, setMyCopy] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | "play" | "settle" | "money">(null);

  const load = useCallback(async () => {
    try {
      const ticket = await loadTicket(tid!);
      setT(ticket);
      if (ticket) {
        const root = ticket.copied_from ?? ticket.id;
        const { data } = await supabase.from("tickets").select("id").eq("copied_from", root).eq("user_id", me).maybeSingle();
        setMyCopy(data?.id ?? null);
      }
    } catch (e) {
      toast(errorText(e));
    }
  }, [tid, me, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const fixtureIds = (t?.selections ?? []).filter((s) => s.fixture_id).map((s) => s.fixture_id);
  useRealtime(
    `ticket-${tid}-${fixtureIds.join(",")}`,
    [
      { table: "tickets", filter: `id=eq.${tid}` },
      { table: "selections", filter: `ticket_id=eq.${tid}` },
      { table: "ticket_reactions", filter: `ticket_id=eq.${tid}` },
      { table: "ticket_follows", filter: `ticket_id=eq.${tid}` },
      ...(fixtureIds.length ? [{ table: "fixtures", filter: `id=in.(${fixtureIds.join(",")})`, event: "UPDATE" as const }] : []),
    ],
    load,
  );
  const live = t?.selections?.some((s) => isLive(s.fixture));
  useEffect(() => {
    if (!live) return;
    const i = window.setInterval(load, 45000);
    return () => window.clearInterval(i);
  }, [live, load]);

  if (t === undefined) return <Loading />;
  if (t === null) return <Navigate to={`/g/${group.id}`} replace />;
  if (t.is_collective && t.collective_id) return <Navigate to={`/g/${group.id}/c/${t.collective_id}`} replace />;

  const mine = t.user_id === me;
  const root = t.copied_from ?? t.id;
  const ownerName = names.get(t.user_id)?.name ?? "?";

  async function settleSelection(s: Selection, status: Selection["status"]) {
    const { error } = await supabase.from("selections").update({ status, settled_by: "manual", live_state: null }).eq("id", s.id);
    if (error) return toast(errorText(error));
    const sels = (t!.selections ?? []).map((x) => (x.id === s.id ? { ...x, status } : x));
    const outcome = ticketOutcome(t!.kind, sels);
    if (outcome !== "pending" && t!.status === "pending") {
      await supabase.rpc("settle_ticket", { p_ticket: t!.id, p_status: outcome });
    }
    load();
  }

  async function remove() {
    if (!confirm("Supprimer ce ticket pour tout le groupe ?")) return;
    const { error } = await supabase.from("tickets").delete().eq("id", t!.id);
    if (error) return toast(errorText(error));
    nav(`/g/${group.id}`, { replace: true });
  }

  const manualSels = mine ? (t.selections ?? []).filter(manual) : [];

  return (
    <>
      <TopBar title={t.copied_from ? "Ma copie" : mine ? "Mon ticket" : `Ticket de ${ownerName}`} back={`/g/${group.id}`} />
      <main className="content" style={{ paddingBottom: 20 }}>
        {t.copied_from && (
          <p className="note">
            Ta copie d'un <Link to={`/g/${group.id}/t/${t.copied_from}`}><b>ticket du groupe</b></Link>. Le chat est partagé avec l'original.
          </p>
        )}
        <TicketCard ticket={t} names={names} onChanged={load} link={false} />

        {manualSels.length > 0 && (
          <div className="card" style={{ marginBottom: 14 }}>
            <b>À clôturer à la main</b>
            <p className="small muted" style={{ margin: "4px 0 8px" }}>Ces paris ne sont pas suivis automatiquement.</p>
            {manualSels.map((s) => (
              <div key={s.id} className="row" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                <span className="grow small">
                  <b>{s.label}</b>
                  <br />
                  <span className="muted">{s.event_label}</span>
                </span>
                <button className="btn small" onClick={() => settleSelection(s, "won")} aria-label="Gagné">✓</button>
                <button className="btn small danger" onClick={() => settleSelection(s, "lost")} aria-label="Perdu">✕</button>
                <button className="btn small ghost" onClick={() => settleSelection(s, "void")} aria-label="Remboursé">↺</button>
              </div>
            ))}
          </div>
        )}

        <div className="row" style={{ flexWrap: "wrap", marginBottom: 6 }}>
          {!mine && !myCopy && t.status === "pending" && (
            <button className="btn primary grow" onClick={() => setSheet("play")}>🎟️ Je le joue aussi</button>
          )}
          {!mine && myCopy && (
            <Link className="btn grow" to={`/g/${group.id}/t/${myCopy}`}>✓ Tu l'as joué · voir ma copie</Link>
          )}
          {mine && (
            <>
              <button className="btn grow" onClick={() => setSheet("money")}>💶 Mise</button>
              <button className="btn grow" onClick={() => setSheet("settle")}>🏁 Clôturer</button>
              {!t.copied_from && <button className="btn danger" onClick={remove} aria-label="Supprimer">🗑️</button>}
            </>
          )}
        </div>

        <h2 className="section-title">Le chat du pari</h2>
        <Chat thread={{ ticket_id: root }} names={names} />
      </main>

      {sheet === "play" && <PlaySheet ticket={t} onClose={() => setSheet(null)} onDone={(id) => { setSheet(null); nav(`/g/${group.id}/t/${id}`); }} />}
      {sheet === "settle" && <SettleSheet ticket={t} onClose={() => setSheet(null)} onDone={() => { setSheet(null); load(); }} />}
      {sheet === "money" && <MoneySheet ticket={t} onClose={() => setSheet(null)} onDone={() => { setSheet(null); load(); }} />}
    </>
  );
}

export function PlaySheet({ ticket, bookTotals, onClose, onDone }: {
  ticket: Ticket; bookTotals?: Partial<Record<string, number>>; onClose: () => void; onDone: (id: string) => void;
}) {
  const toast = useToast();
  const [stake, setStake] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const choices = BOOKS.filter((b) => bookTotals?.[b.key]);
  const [book, setBook] = useState<string | null>(() => {
    if (!choices.length) return null;
    return [...choices].sort((a, b) => (bookTotals![b.key] ?? 0) - (bookTotals![a.key] ?? 0))[0].key;
  });
  const chosen = BOOKS.find((b) => b.key === book);
  const odds = book && bookTotals?.[book] ? bookTotals[book]! : ticket.total_odds;
  async function play() {
    setBusy(true);
    const { data, error } = await supabase.rpc("play_ticket", {
      p_ticket: ticket.id,
      p_stake: stake,
      p_bookmaker: chosen?.name ?? null,
      p_total_odds: book ? odds : null,
    });
    setBusy(false);
    if (error) return toast(errorText(error));
    toast("Ticket ajouté à tes paris 🎟️");
    onDone(data as string);
  }
  return (
    <Sheet title="Je le joue aussi" onClose={onClose}>
      <p className="muted">Joue-le chez ton bookmaker, puis enregistre-le ici : il comptera dans tes stats et tu recevras le direct.</p>
      {choices.length > 0 && (
        <div className="field">
          <span>Joué chez</span>
          <div className="seg">
            {choices.map((b) => (
              <button key={b.key} className={book === b.key ? "on" : ""} onClick={() => setBook(b.key)}>
                {b.name}
                <small>cote {fmtOdds(bookTotals![b.key])}</small>
              </button>
            ))}
            <button className={book === null ? "on" : ""} onClick={() => setBook(null)}>
              Autre<small>cote {fmtOdds(ticket.total_odds)}</small>
            </button>
          </div>
        </div>
      )}
      <label className="field">
        <span>Ma mise (facultatif)</span>
        <DecimalInput value={stake} onChange={setStake} placeholder="5 €" />
      </label>
      {stake !== null && odds && <p className="small muted">Gain possible : {fmtEuros(stake * Number(odds))}</p>}
      <button className="btn primary block" disabled={busy} onClick={play}>Enregistrer</button>
    </Sheet>
  );
}

function SettleSheet({ ticket, onClose, onDone }: { ticket: Ticket; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<Ticket["status"]>(ticket.status === "pending" ? "won" : ticket.status);
  const [cashout, setCashout] = useState<number | null>(ticket.ticket_money?.cashout_amount ?? null);
  async function save() {
    if (status === "cashout" && cashout === null) return toast("Indique le montant encaissé");
    const { error } = await supabase.rpc("settle_ticket", { p_ticket: ticket.id, p_status: status, p_cashout: cashout });
    if (error) return toast(errorText(error));
    onDone();
  }
  return (
    <Sheet title="Clôturer le ticket" onClose={onClose}>
      <p className="muted small">Les matchs suivis se règlent tout seuls. Utilise ceci pour un cash out, un système ou une correction.</p>
      <div className="seg" style={{ marginBottom: 14 }}>
        {(["won", "lost", "void", "cashout", "pending"] as const).map((s) => (
          <button key={s} className={status === s ? "on" : ""} onClick={() => setStatus(s)}>
            {{ won: "Gagné", lost: "Perdu", void: "Remb.", cashout: "Cash out", pending: "En cours" }[s]}
          </button>
        ))}
      </div>
      {status === "cashout" && (
        <label className="field">
          <span>Montant encaissé</span>
          <DecimalInput value={cashout} onChange={setCashout} placeholder="18 €" />
        </label>
      )}
      <button className="btn primary block" onClick={save}>Valider</button>
    </Sheet>
  );
}

function MoneySheet({ ticket, onClose, onDone }: { ticket: Ticket; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [stake, setStake] = useState<number | null>(ticket.ticket_money?.stake ?? null);
  const [visible, setVisible] = useState(ticket.stake_visible);
  async function save() {
    const { error } = await supabase.from("ticket_money").upsert({ ticket_id: ticket.id, stake });
    if (error) return toast(errorText(error));
    if (visible !== ticket.stake_visible) await supabase.from("tickets").update({ stake_visible: visible }).eq("id", ticket.id);
    if (ticket.status !== "pending") await supabase.rpc("settle_ticket", { p_ticket: ticket.id, p_status: ticket.status, p_cashout: ticket.ticket_money?.cashout_amount ?? null });
    onDone();
  }
  return (
    <Sheet title="Ma mise" onClose={onClose}>
      <label className="field">
        <span>Mise</span>
        <DecimalInput value={stake} onChange={setStake} placeholder="10 €" />
      </label>
      <div className="toggle">
        <span>Visible par le groupe</span>
        <Switch on={visible} onChange={setVisible} label="Mise visible" />
      </div>
      <button className="btn primary block" onClick={save}>Enregistrer</button>
    </Sheet>
  );
}
