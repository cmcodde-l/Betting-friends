import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { loadTicket, seenSwipeHint, useRealtime } from "../lib/data";
import {
  BOOKS, bookName, errorText, fmtEuros, fmtOdds, oddOf, OUTCOMES, outcomeShort, pickLabel, REACTIONS, started, ticketSummary, whenShort,
} from "../lib/format";
import type { Book, MatchEvent, Outcome, SharedTicket, TicketPick } from "../lib/types";
import { Avatar, BookBadge, Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import { SwipeRow } from "../components/SwipeRow";
import { MatchPicker } from "../components/MatchPicker";
import { Chat } from "../components/Chat";
import { useGroup } from "./GroupLayout";

const STATUS = { empty: "Vide", open: "En cours", won: "Gagné", lost: "Perdu" };

export default function TicketPage() {
  const { tid } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { group, members, who } = useGroup();
  const { session, profile, refreshProfile } = useAuth();
  const me = session!.user.id;
  const book: Book = profile?.bookmaker ?? "winamax_fr";

  const [t, setT] = useState<SharedTicket | null | undefined>(undefined);
  const [tab, setTab] = useState<"picks" | "chat">("picks");
  const [picker, setPicker] = useState<{ replace?: TicketPick } | null>(params.get("ajouter") ? {} : null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"menu" | "rename" | "delete" | "book" | null>(null);
  const [chatCount, setChatCount] = useState<number | null>(null);

  const load = useCallback(() => {
    loadTicket(tid!).then(setT).catch((e) => toast(errorText(e)));
  }, [tid, toast]);
  useEffect(load, [load]);
  useEffect(() => {
    if (params.get("ajouter")) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Temps réel : sélections, mises et réactions de ce ticket. Les suppressions n'arrivent
  // qu'avec la clé : on recharge si elle concerne une ligne affichée.
  const ids = useRef(new Set<string>());
  ids.current = new Set(t?.shared_picks.map((p) => p.id) ?? []);
  useRealtime(`ticket-${tid}`, [
    { table: "shared_tickets", filter: `id=eq.${tid}` },
    { table: "shared_picks", filter: `ticket_id=eq.${tid}` },
    { table: "shared_picks", event: "DELETE" },
    { table: "shared_stakes", filter: `ticket_id=eq.${tid}` },
    { table: "shared_reactions", filter: `ticket_id=eq.${tid}` },
    { table: "shared_reactions", event: "DELETE" },
  ], (payload) => {
    if (payload?.eventType === "DELETE" && payload.table === "shared_picks" && !ids.current.has(payload.old?.id)) return;
    load();
  });

  const chosen = useMemo(() => new Map((t?.shared_picks ?? []).map((p) => [p.event_id, p.pick] as [string, Outcome])), [t]);

  if (t === undefined) return <Loading />;
  if (t === null) {
    return (
      <div className="screen">
        <header className="bar"><Link to={`/g/${group.id}`} className="icon-btn" aria-label="Retour"><Icon name="back" /></Link><h1 className="bar-h1">Ticket introuvable</h1></header>
        <main className="scroll pad"><p className="muted">Ce ticket a été supprimé.</p></main>
      </div>
    );
  }

  const picks = t.shared_picks;
  const summary = ticketSummary(picks, book);
  const mineStake = t.shared_stakes.find((s) => s.user_id === me);
  const canDelete = t.created_by === me || members.some((m) => m.id === me && m.role === "admin");

  // --- Actions sur les sélections ---------------------------------------------------
  async function onPick(m: MatchEvent, o: Outcome): Promise<boolean> {
    const base = { event_id: m.id, home: m.home_team, away: m.away_team, league: m.league, country: m.country, kickoff: m.commence_time, odds: m.odds, pick: o, result: "pending" };
    const existing = picks.find((p) => p.event_id === m.id);
    let error;
    if (picker?.replace) {
      if (existing && existing.id !== picker.replace.id) {
        toast("Ce match est déjà dans le ticket");
        return false;
      }
      ({ error } = await supabase.from("shared_picks").update(base).eq("id", picker.replace.id));
      if (!error) toast(`${m.home_team} – ${m.away_team} remplace ${picker.replace.home} – ${picker.replace.away}`);
    } else if (existing) {
      ({ error } = existing.pick === o
        ? await supabase.from("shared_picks").delete().eq("id", existing.id)
        : await supabase.from("shared_picks").update({ pick: o }).eq("id", existing.id));
    } else {
      ({ error } = await supabase.from("shared_picks").insert({ ...base, ticket_id: t!.id, added_by: me }));
    }
    if (error) {
      toast(errorText(error));
      return false;
    }
    load();
    return true;
  }

  async function changePick(p: TicketPick, o: Outcome) {
    if (p.pick === o || started(p.kickoff)) return;
    setT((cur) => cur && { ...cur, shared_picks: cur.shared_picks.map((x) => (x.id === p.id ? { ...x, pick: o } : x)) });
    const { error } = await supabase.from("shared_picks").update({ pick: o }).eq("id", p.id);
    if (error) toast(errorText(error));
    load();
  }

  async function removePick(p: TicketPick) {
    setT((cur) => cur && { ...cur, shared_picks: cur.shared_picks.filter((x) => x.id !== p.id) });
    const { error } = await supabase.from("shared_picks").delete().eq("id", p.id);
    if (error) toast(errorText(error));
    else toast(`${p.home} – ${p.away} retiré`);
    load();
  }

  async function setResult(p: TicketPick, result: TicketPick["result"]) {
    const { error } = await supabase.from("shared_picks").update({ result }).eq("id", p.id);
    if (error) toast(errorText(error));
    load();
  }

  async function toggleReaction(emoji: string) {
    const mine = t!.shared_reactions.some((r) => r.user_id === me && r.emoji === emoji);
    setT((cur) => cur && {
      ...cur,
      shared_reactions: mine
        ? cur.shared_reactions.filter((r) => !(r.user_id === me && r.emoji === emoji))
        : [...cur.shared_reactions, { ticket_id: cur.id, user_id: me, emoji }],
    });
    const { error } = mine
      ? await supabase.from("shared_reactions").delete().match({ ticket_id: t!.id, user_id: me, emoji })
      : await supabase.from("shared_reactions").insert({ ticket_id: t!.id, user_id: me, emoji });
    if (error) {
      toast(errorText(error));
      load();
    }
  }

  async function setBook(b: Book) {
    const { error } = await supabase.from("profiles").update({ bookmaker: b }).eq("id", me);
    if (error) return toast(errorText(error));
    await refreshProfile();
    setSheet(null);
    toast(`Cotes ${bookName(b)} affichées`);
  }

  const others = t.shared_stakes.filter((s) => s.user_id !== me && Number(s.stake) > 0);
  const showHint = picks.length > 0 && !seenSwipeHint();

  return (
    <div className="screen ticket-screen">
      <header className="bar">
        <Link to={`/g/${group.id}`} className="icon-btn" aria-label="Retour aux tickets"><Icon name="back" /></Link>
        <button className="bar-h1 as-btn" onClick={() => setSheet("rename")} aria-label="Renommer le ticket">
          <span className="ellipsis">{t.title}</span>
          <span className={`pill s-${summary.status}`}>{STATUS[summary.status]}</span>
        </button>
        <button className="icon-btn" onClick={() => setSheet("menu")} aria-label="Plus d'actions"><Icon name="more" /></button>
      </header>

      <section className={`slip ${tab === "chat" ? "compact" : ""}`} aria-label="Résumé du ticket">
        <div className="slip-figures">
          <button className="slip-fig odds" onClick={() => setSheet("book")} aria-label={`Cote totale chez ${bookName(book)}, changer de bookmaker`}>
            <small><BookBadge book={book} size={16} /> Cote</small>
            <b>{fmtOdds(summary.total)}</b>
          </button>
          <StakeStepper
            key={t.id}
            initial={mineStake ? Number(mineStake.stake) : Number(profile?.default_stake ?? 10)}
            saved={!!mineStake}
            onSave={async (v) => {
              const { error } = await supabase.from("shared_stakes").upsert({ ticket_id: t.id, user_id: me, stake: v, updated_at: new Date().toISOString() });
              if (error) toast(errorText(error));
            }}
            gain={summary.total}
          />
        </div>
        {summary.missing > 0 && (
          <p className="slip-note">{summary.missing} match{summary.missing > 1 ? "s" : ""} sans cote chez {bookName(book)} : gain non calculable.</p>
        )}
        <div className="slip-social">
          <div className="reactions">
            {REACTIONS.map((e) => {
              const n = t.shared_reactions.filter((r) => r.emoji === e).length;
              const mine = t.shared_reactions.some((r) => r.emoji === e && r.user_id === me);
              return (
                <button key={e} className={`react ${mine ? "on" : ""}`} onClick={() => toggleReaction(e)} aria-pressed={mine} aria-label={`Réagir ${e}`}>
                  {e}{n > 0 && <span>{n}</span>}
                </button>
              );
            })}
          </div>
          {others.length > 0 && (
            <div className="stakers" aria-label="Mises des potes">
              {others.map((s) => (
                <span key={s.user_id} className="staker" title={who(s.user_id).name}>
                  <Avatar emoji={who(s.user_id).emoji} size={20} />
                  {fmtEuros(Number(s.stake))}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="tabs-wrap">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "picks", label: <>Matchs <span className="count">{picks.length}</span></> },
            { value: "chat", label: <>Chat <span className="count">{chatCount ?? t.messages?.[0]?.count ?? 0}</span></> },
          ]}
        />
      </div>

      {tab === "picks" ? (
        <>
          <main className="scroll picks-scroll">
            {picks.length === 0 ? (
              <div className="empty small">
                <p>Ce ticket est vide. Ajoute des matchs : tes potes pourront les changer ou en ajouter.</p>
              </div>
            ) : (
              <ul className="pick-list">
                {picks.map((p) => (
                  <li key={p.id}>
                    <PickRow
                      p={p}
                      book={book}
                      addedBy={who(p.added_by)}
                      open={openRow === p.id}
                      onOpenChange={(o) => setOpenRow(o ? p.id : null)}
                      onChange={(o) => changePick(p, o)}
                      onReplace={() => setPicker({ replace: p })}
                      onRemove={() => removePick(p)}
                      onResult={(r) => setResult(p, r)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {showHint && (
              <p className="hint" onClick={() => seenSwipeHint(true)}>
                Glisse un match vers la gauche pour le remplacer ou le retirer. Touche 1, N ou 2 pour changer le choix.
              </p>
            )}
          </main>
          <footer className="dock">
            <button className="btn primary block big" onClick={() => setPicker({})}>
              <Icon name="plus" /> Ajouter un match
            </button>
          </footer>
        </>
      ) : (
        <Chat ticketId={t.id} me={me} who={who} onCount={setChatCount} />
      )}

      {picker && (
        <MatchPicker
          book={book}
          chosen={chosen}
          replacing={picker.replace ? `${picker.replace.home} – ${picker.replace.away}` : null}
          onPick={onPick}
          onClose={() => setPicker(null)}
        />
      )}

      {sheet === "menu" && (
        <Sheet title="Ticket" onClose={() => setSheet(null)}>
          <div className="menu">
            <button onClick={() => setSheet("rename")}><Icon name="pen" /> Renommer</button>
            <button onClick={async () => {
              const url = `${location.origin}${import.meta.env.BASE_URL}g/${group.id}/t/${t.id}`;
              try {
                if (navigator.share) await navigator.share({ title: t.title, url });
                else {
                  await navigator.clipboard.writeText(url);
                  toast("Lien du ticket copié");
                }
              } catch { /* annulé */ }
              setSheet(null);
            }}><Icon name="share" /> Partager le lien</button>
            <button onClick={() => setSheet("book")}><Icon name="swap" /> Changer de bookmaker</button>
            {canDelete && <button className="danger" onClick={() => setSheet("delete")}><Icon name="trash" /> Supprimer le ticket</button>}
          </div>
        </Sheet>
      )}
      {sheet === "rename" && <RenameSheet title={t.title} onClose={() => setSheet(null)} onSave={async (title) => {
        const { error } = await supabase.from("shared_tickets").update({ title }).eq("id", t.id);
        if (error) return toast(errorText(error));
        setSheet(null);
        load();
      }} />}
      {sheet === "delete" && (
        <Sheet title="Supprimer ce ticket ?" onClose={() => setSheet(null)}>
          <p className="muted">Les matchs, les mises et le chat de « {t.title} » seront effacés pour tout le groupe.</p>
          <div className="row-btns">
            <button className="btn ghost" onClick={() => setSheet(null)}>Annuler</button>
            <button className="btn danger" onClick={async () => {
              const { error } = await supabase.from("shared_tickets").delete().eq("id", t.id);
              if (error) return toast(errorText(error));
              toast("Ticket supprimé");
              nav(`/g/${group.id}`, { replace: true });
            }}>Supprimer</button>
          </div>
        </Sheet>
      )}
      {sheet === "book" && (
        <Sheet title="Mon bookmaker" onClose={() => setSheet(null)}>
          <p className="muted">Les cotes et le gain affichés sont ceux de ton bookmaker. Chacun choisit le sien.</p>
          <div className="book-choice">
            {BOOKS.map((b) => (
              <button key={b.key} className={book === b.key ? "on" : ""} onClick={() => setBook(b.key)}>
                <BookBadge book={b.key} size={30} />
                <span>{b.name}</span>
                {book === b.key && <Icon name="check" />}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}

function PickRow({ p, book, addedBy, open, onOpenChange, onChange, onReplace, onRemove, onResult }: {
  p: TicketPick;
  book: Book;
  addedBy: { name: string; emoji: string };
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChange: (o: Outcome) => void;
  onReplace: () => void;
  onRemove: () => void;
  onResult: (r: TicketPick["result"]) => void;
}) {
  const live = started(p.kickoff);
  const actions = live
    ? [
        { label: "Gagné", icon: "check", tone: "win" as const, onClick: () => onResult(p.result === "won" ? "pending" : "won") },
        { label: "Perdu", icon: "x", tone: "loss" as const, onClick: () => onResult(p.result === "lost" ? "pending" : "lost") },
        { label: "Retirer", icon: "trash", tone: "danger" as const, onClick: onRemove },
      ]
    : [
        { label: "Remplacer", icon: "swap", tone: "ink" as const, onClick: onReplace },
        { label: "Retirer", icon: "trash", tone: "danger" as const, onClick: onRemove },
      ];
  return (
    <SwipeRow actions={actions} open={open} onOpenChange={onOpenChange}>
      <div className={`pick-row res-${p.result} ${live ? "live" : ""}`}>
        <div className="pr-info">
          <span className="pr-meta">
            <span className="pr-when">{live ? (p.result === "pending" ? "Commencé" : p.result === "won" ? "Gagné" : p.result === "lost" ? "Perdu" : "Remboursé") : whenShort(p.kickoff)}</span>
            {p.league && <span className="pr-league">{p.league}</span>}
          </span>
          <span className="pr-teams">
            <span className={p.pick === "1" ? "chosen" : ""}>{p.home}</span>
            <span className={p.pick === "2" ? "chosen" : ""}>{p.away}</span>
          </span>
          <span className="pr-by" title={`Ajouté par ${addedBy.name}`}>{addedBy.emoji} {pickLabel(p)}</span>
        </div>
        <div className="odds3" role="radiogroup" aria-label={`${p.home} – ${p.away}`}>
          {OUTCOMES.map((o) => (
            <button
              key={o}
              role="radio"
              aria-checked={p.pick === o}
              className={`odd ${p.pick === o ? "on" : ""}`}
              disabled={live && p.pick !== o}
              onClick={() => onChange(o)}
            >
              <small>{outcomeShort(o)}</small>
              <b>{fmtOdds(oddOf(p.odds, book, o))}</b>
            </button>
          ))}
        </div>
      </div>
    </SwipeRow>
  );
}

function StakeStepper({ initial, saved, onSave, gain }: { initial: number; saved: boolean; onSave: (v: number) => Promise<void>; gain: number | null }) {
  const [v, setV] = useState(initial);
  const [editing, setEditing] = useState(false);
  const timer = useRef<number>();
  const commit = (n: number) => {
    const val = Math.max(0, Math.min(100000, Math.round(n * 100) / 100));
    setV(val);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onSave(val), 600);
  };
  const step = v < 20 ? 1 : v < 100 ? 5 : 10;
  return (
    <>
      <div className="slip-fig stake">
        <small>Ma mise{!saved && " (par défaut)"}</small>
        <div className="stepper">
          <button onClick={() => commit(v - step)} aria-label="Baisser la mise" disabled={v <= 0}><Icon name="minus" size={16} /></button>
          {editing ? (
            <input
              autoFocus
              inputMode="decimal"
              defaultValue={String(v).replace(".", ",")}
              aria-label="Ma mise en euros"
              onBlur={(e) => {
                setEditing(false);
                const n = Number(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""));
                if (Number.isFinite(n)) commit(n);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          ) : (
            <button className="amount" onClick={() => setEditing(true)} aria-label="Saisir ma mise">{fmtEuros(v)}</button>
          )}
          <button onClick={() => commit(v + step)} aria-label="Augmenter la mise"><Icon name="plus" size={16} /></button>
        </div>
      </div>
      <div className="slip-fig gain">
        <small>Gain potentiel</small>
        <b>{gain ? fmtEuros(v * gain, 2) : "–"}</b>
      </div>
    </>
  );
}

function RenameSheet({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (t: string) => void }) {
  const [v, setV] = useState(title);
  return (
    <Sheet title="Nom du ticket" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSave(v.trim()); }}>
        <input className="input" autoFocus value={v} maxLength={60} onChange={(e) => setV(e.target.value)} aria-label="Nom du ticket" />
        <button className="btn primary block" style={{ marginTop: 12 }} disabled={!v.trim()}>Enregistrer</button>
      </form>
    </Sheet>
  );
}
