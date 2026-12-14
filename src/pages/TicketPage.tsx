import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { loadActivity, loadTicket, seenSwipeHint, useRealtime } from "../lib/data";
import {
  BOOKS, bookName, errorText, fmtEuros, fmtOdds, oddOf, OUTCOMES, outcomeShort, pickLabel, REACTIONS, STATUS_LABEL, started,
  ticketSummary, timeAgo, totalOdds, whenShort,
} from "../lib/format";
import type { Activity, Book, MatchEvent, Outcome, SharedTicket, TicketPick } from "../lib/types";
import { Avatar, BookBadge, Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import { type SwipeAction, SwipeRow } from "../components/SwipeRow";
import { MatchPicker } from "../components/MatchPicker";
import { MatchInfo } from "../components/MatchInfo";
import { Chat } from "../components/Chat";
import { useGroup } from "./GroupLayout";

type Who = (id: string | null | undefined) => { name: string; emoji: string; book: Book };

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
  const [activity, setActivity] = useState<Activity[]>([]);
  const [tab, setTab] = useState<"picks" | "chat">("picks");
  const [picker, setPicker] = useState<{ replace?: TicketPick } | null>(params.get("ajouter") ? {} : null);
  const [info, setInfo] = useState<TicketPick | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"menu" | "rename" | "delete" | "book" | "players" | null>(null);
  const [chatCount, setChatCount] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => {
    loadTicket(tid!).then(setT).catch((e) => toast(errorText(e)));
  }, [tid, toast]);
  const loadLog = useCallback(() => {
    loadActivity(tid!).then(setActivity).catch(() => {});
  }, [tid]);
  useEffect(load, [load]);
  useEffect(loadLog, [loadLog]);
  useEffect(() => {
    if (params.get("ajouter")) setParams({}, { replace: true });
    const timer = window.setInterval(() => setNow(Date.now()), 20000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Temps réel. Les suppressions n'arrivent qu'avec la clé : on ne recharge que si elle nous concerne.
  const ids = useRef(new Set<string>());
  ids.current = new Set(t?.shared_picks.map((p) => p.id) ?? []);
  useRealtime(`ticket-${tid}`, [
    { table: "shared_tickets", filter: `id=eq.${tid}` },
    { table: "shared_picks", filter: `ticket_id=eq.${tid}` },
    { table: "shared_picks", event: "DELETE" },
    { table: "shared_stakes", filter: `ticket_id=eq.${tid}` },
    { table: "shared_reactions", filter: `ticket_id=eq.${tid}` },
    { table: "shared_reactions", event: "DELETE" },
    { table: "shared_pick_votes" },
  ], (payload) => {
    const pickId = payload?.new?.pick_id ?? payload?.old?.pick_id;
    if (payload?.table === "shared_pick_votes" && !ids.current.has(pickId)) return;
    if (payload?.eventType === "DELETE" && payload.table === "shared_picks" && !ids.current.has(payload.old?.id)) return;
    load();
  });
  useRealtime(`log-${tid}`, [{ table: "shared_activity", filter: `ticket_id=eq.${tid}`, event: "INSERT" }], loadLog);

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
  const summary = ticketSummary(picks, book, now);
  const locked = summary.status !== "open" && summary.status !== "empty";
  const mine = t.shared_stakes.find((s) => s.user_id === me);
  const canDelete = t.created_by === me || members.some((m) => m.id === me && m.role === "admin");
  const players = t.shared_stakes.filter((s) => s.played);

  // --- Sélections -----------------------------------------------------------------------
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
    if (p.pick === o || locked) return;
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

  async function vote(p: TicketPick, v: 1 | -1) {
    const current = p.shared_pick_votes?.find((x) => x.user_id === me)?.vote;
    const { error } = current === v
      ? await supabase.from("shared_pick_votes").delete().match({ pick_id: p.id, user_id: me })
      : await supabase.from("shared_pick_votes").upsert({ pick_id: p.id, user_id: me, vote: v });
    if (error) toast(errorText(error));
    load();
  }

  // --- Mise, « j'ai joué », réactions --------------------------------------------------
  async function saveStake(patch: { stake?: number; played?: boolean | null }) {
    const row = {
      ticket_id: t!.id,
      user_id: me,
      stake: patch.stake ?? (mine ? Number(mine.stake) : Number(profile?.default_stake ?? 10)),
      played: patch.played === undefined ? mine?.played ?? null : patch.played,
      updated_at: new Date().toISOString(),
    };
    setT((cur) => cur && { ...cur, shared_stakes: [...cur.shared_stakes.filter((s) => s.user_id !== me), row] });
    const { error } = await supabase.from("shared_stakes").upsert(row);
    if (error) {
      toast(errorText(error));
      load();
    }
  }

  async function toggleReaction(emoji: string) {
    const has = t!.shared_reactions.some((r) => r.user_id === me && r.emoji === emoji);
    setT((cur) => cur && {
      ...cur,
      shared_reactions: has
        ? cur.shared_reactions.filter((r) => !(r.user_id === me && r.emoji === emoji))
        : [...cur.shared_reactions, { ticket_id: cur.id, user_id: me, emoji }],
    });
    const { error } = has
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

  const stake = mine ? Number(mine.stake) : Number(profile?.default_stake ?? 10);
  const gainLabel = summary.status === "won" ? "Gagné" : summary.status === "lost" ? "Perdu" : "Gain potentiel";
  const showHint = picks.length > 0 && !locked && !seenSwipeHint();
  const lastEdit = (p: TicketPick) => activity.find((a) => a.pick_id === p.id && (a.kind === "change" || a.kind === "replace"));

  return (
    <div className="screen ticket-screen">
      <header className="bar">
        <Link to={`/g/${group.id}`} className="icon-btn" aria-label="Retour aux tickets"><Icon name="back" /></Link>
        <button className="bar-h1 as-btn" onClick={() => setSheet("rename")} aria-label="Renommer le ticket">
          <span className="ellipsis">{t.title}</span>
          <span className={`pill s-${summary.status}`}>{summary.status === "locked" && <Icon name="lock" size={12} />}{STATUS_LABEL[summary.status]}</span>
        </button>
        <button className="icon-btn" onClick={() => setSheet("menu")} aria-label="Plus d'actions"><Icon name="more" /></button>
      </header>

      <section className={`slip st-${summary.status} ${tab === "chat" ? "compact" : ""}`} aria-label="Résumé du ticket">
        <div className="slip-figures">
          <button className="slip-fig odds" onClick={() => setSheet("book")} aria-label={`Cote totale chez ${bookName(book)}, changer de bookmaker`}>
            <small><BookBadge book={book} size={16} /> Cote</small>
            <b>{fmtOdds(summary.total)}</b>
          </button>
          <div className="slip-fig stake">
            <small>Ma mise{!mine && " (par défaut)"}</small>
            <StakeStepper key={t.id} value={stake} onChange={(v) => saveStake({ stake: v })} />
          </div>
          <div className="slip-fig gain">
            <small>{gainLabel}</small>
            <b>{summary.total ? fmtEuros(stake * summary.total, 2) : "–"}</b>
          </div>
        </div>
        <p className="slip-note">
          {summary.status === "open" && summary.lockAt
            ? <>Se verrouille {whenShort(new Date(summary.lockAt).toISOString()).toLowerCase()}, 5 min avant le 1er match.</>
            : summary.status === "locked"
              ? <><Icon name="lock" size={12} /> Verrouillé : les matchs ne peuvent plus changer.</>
              : summary.status === "empty" ? "Ajoute des matchs : le ticket se verrouille 5 min avant le premier."
              : null}
          {summary.missing > 0 && ` ${summary.missing} match${summary.missing > 1 ? "s" : ""} sans cote chez ${bookName(book)}.`}
        </p>
        <div className="slip-social">
          <button className={`played ${mine?.played ? "on" : ""}`} onClick={() => saveStake({ played: !mine?.played })} aria-pressed={!!mine?.played}>
            <Icon name={mine?.played ? "check" : "plus"} size={15} /> {mine?.played ? "Joué" : "J'ai joué"}
          </button>
          <button className="players-btn" onClick={() => setSheet("players")} aria-label="Qui a joué le ticket">
            <span className="stack">
              {members.slice(0, 5).map((m) => {
                const s = t.shared_stakes.find((x) => x.user_id === m.id);
                return <span key={m.id} className={`pl ${s?.played ? "yes" : s?.played === false ? "no" : ""}`}><Avatar emoji={m.avatar_emoji} size={22} /></span>;
              })}
            </span>
            <small>{players.length}/{members.length}</small>
          </button>
          <div className="reactions">
            {REACTIONS.map((e) => {
              const n = t.shared_reactions.filter((r) => r.emoji === e).length;
              const on = t.shared_reactions.some((r) => r.emoji === e && r.user_id === me);
              return (
                <button key={e} className={`react ${on ? "on" : ""}`} onClick={() => toggleReaction(e)} aria-pressed={on} aria-label={`Réagir ${e}`}>
                  {e}{n > 0 && <span>{n}</span>}
                </button>
              );
            })}
          </div>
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
                      me={me}
                      who={who}
                      edit={lastEdit(p)}
                      locked={locked}
                      open={openRow === p.id}
                      onOpenChange={(o) => setOpenRow(o ? p.id : null)}
                      onChange={(o) => changePick(p, o)}
                      onReplace={() => setPicker({ replace: p })}
                      onRemove={() => removePick(p)}
                      onResult={(r) => setResult(p, r)}
                      onVote={(v) => vote(p, v)}
                      onInfo={() => setInfo(p)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {showHint && (
              <p className="hint" onClick={() => seenSwipeHint(true)}>
                Touche un match pour ses infos, 1, N ou 2 pour changer le choix. Glisse-le vers la gauche pour le remplacer ou le retirer.
              </p>
            )}
            <ActivityList items={activity} who={who} />
          </main>
          <footer className="dock">
            {locked ? (
              <p className={`dock-state s-${summary.status}`}>
                {summary.status === "won" ? "Ticket gagné 🎉" : summary.status === "lost" ? "Ticket perdu" : "Ticket verrouillé : place au match !"}
                {players.length > 0 && <small> Joué par {players.length} pote{players.length > 1 ? "s" : ""}</small>}
              </p>
            ) : (
              <button className="btn primary block big" onClick={() => setPicker({})}>
                <Icon name="plus" /> Ajouter un match
              </button>
            )}
          </footer>
        </>
      ) : (
        <Chat ticketId={t.id} me={me} who={who} onCount={setChatCount} />
      )}

      {picker && !locked && (
        <MatchPicker
          book={book}
          chosen={chosen}
          replacing={picker.replace ? `${picker.replace.home} – ${picker.replace.away}` : null}
          onPick={onPick}
          onClose={() => setPicker(null)}
        />
      )}
      {info && <MatchInfo pick={info} book={book} onClose={() => setInfo(null)} />}

      {sheet === "players" && <PlayersSheet t={t} members={members} me={me} onClose={() => setSheet(null)} onPlayed={(v) => saveStake({ played: v })} />}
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

function pickState(p: TicketPick): { text: string; cls: string } {
  if (p.result === "won") return { text: `Gagné${p.score ? ` ${p.score}` : ""}`, cls: "won" };
  if (p.result === "lost") return { text: `Perdu${p.score ? ` ${p.score}` : ""}`, cls: "lost" };
  if (p.result === "void") return { text: "Remboursé", cls: "" };
  if (p.status === "live") return { text: `En direct${p.minute ? ` ${p.minute}'` : ""}${p.score ? ` ${p.score}` : ""}`, cls: "live" };
  if (p.status === "ended") return { text: `Terminé${p.score ? ` ${p.score}` : ""}`, cls: "" };
  if (started(p.kickoff)) return { text: "Commencé", cls: "live" };
  return { text: whenShort(p.kickoff), cls: "" };
}

function PickRow({ p, book, me, who, edit, locked, open, onOpenChange, onChange, onReplace, onRemove, onResult, onVote, onInfo }: {
  p: TicketPick;
  book: Book;
  me: string;
  who: Who;
  edit?: Activity;
  locked: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChange: (o: Outcome) => void;
  onReplace: () => void;
  onRemove: () => void;
  onResult: (r: TicketPick["result"]) => void;
  onVote: (v: 1 | -1) => void;
  onInfo: () => void;
}) {
  const st = pickState(p);
  const begun = started(p.kickoff);
  const actions: SwipeAction[] = !locked
    ? [
        { label: "Remplacer", icon: "swap", tone: "ink", onClick: onReplace },
        { label: "Retirer", icon: "trash", tone: "danger", onClick: onRemove },
      ]
    : begun && p.result === "pending"
      ? [
          { label: "Gagné", icon: "check", tone: "win", onClick: () => onResult("won") },
          { label: "Perdu", icon: "x", tone: "loss", onClick: () => onResult("lost") },
        ]
      : begun
        ? [{ label: "Annuler", icon: "back", tone: "ink", onClick: () => onResult("pending") }]
        : [];
  const votes = p.shared_pick_votes ?? [];
  const up = votes.filter((v) => v.vote === 1).length, down = votes.filter((v) => v.vote === -1).length;
  const myVote = votes.find((v) => v.user_id === me)?.vote;
  const by = who(p.added_by);
  const editor = edit ? who(edit.actor) : null;
  const editText = edit && editor
    ? edit.kind === "replace"
      ? `${editor.name} a remplacé ${edit.detail.from_label ?? "un match"}`
      : `${editor.name} a changé ${outcomeShort(edit.detail.from_pick ?? "1")} → ${outcomeShort(edit.detail.pick ?? "1")}`
    : null;

  return (
    <SwipeRow actions={actions} open={open} onOpenChange={onOpenChange}>
      <div className={`pick-row res-${p.result} ${st.cls === "live" ? "live" : ""}`}>
        <button className="pr-info" onClick={onInfo} aria-label={`Infos sur ${p.home} – ${p.away}`}>
          <span className="pr-meta">
            <span className={`pr-when ${st.cls}`}>{st.text}</span>
            {p.league && <span className="pr-league">{p.league}</span>}
          </span>
          <span className="pr-teams">
            <span className={p.pick === "1" ? "chosen" : ""}>{p.home}</span>
            <span className={p.pick === "2" ? "chosen" : ""}>{p.away}</span>
          </span>
        </button>
        <div className="odds3" role="radiogroup" aria-label={`${p.home} – ${p.away}`}>
          {OUTCOMES.map((o) => (
            <button
              key={o}
              role="radio"
              aria-checked={p.pick === o}
              className={`odd ${p.pick === o ? "on" : ""}`}
              disabled={locked && p.pick !== o}
              onClick={() => onChange(o)}
            >
              <small>{outcomeShort(o)}</small>
              <b>{fmtOdds(oddOf(p.odds, book, o))}</b>
            </button>
          ))}
        </div>
        <div className="pr-foot">
          <span className="pr-by">
            {editText ? <>{editor!.emoji} {editText}</> : <>{by.emoji} {by.name} : {pickLabel(p)}</>}
          </span>
          <span className="votes">
            <button className={myVote === 1 ? "on" : ""} onClick={() => onVote(1)} aria-pressed={myVote === 1} aria-label="J'aime ce choix">👍{up > 0 && <b>{up}</b>}</button>
            <button className={myVote === -1 ? "on" : ""} onClick={() => onVote(-1)} aria-pressed={myVote === -1} aria-label="Je n'aime pas ce choix">👎{down > 0 && <b>{down}</b>}</button>
          </span>
        </div>
      </div>
    </SwipeRow>
  );
}

function activityText(a: Activity, name: string): string {
  const pick = (o?: Outcome) => (o === "X" ? "nul" : o ?? "");
  switch (a.kind) {
    case "add": return `${name} a ajouté ${a.label} (${pick(a.detail.pick)})`;
    case "change": return `${name} a changé ${a.label} : ${pick(a.detail.from_pick)} → ${pick(a.detail.pick)}`;
    case "replace": return `${name} a remplacé ${a.detail.from_label} par ${a.label} (${pick(a.detail.pick)})`;
    case "remove": return `${name} a retiré ${a.label}`;
    case "result": return `${a.label} : ${a.detail.result === "won" ? "gagné" : a.detail.result === "lost" ? "perdu" : "remboursé"}${a.detail.score ? ` (${a.detail.score})` : ""}`;
  }
}

function ActivityList({ items, who }: { items: Activity[]; who: Who }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, 4);
  return (
    <section className="activity" aria-label="Activité du ticket">
      <h3>Activité</h3>
      <ol>
        {shown.map((a) => {
          const w = a.actor ? who(a.actor) : { name: "Résultat", emoji: "🏁" };
          return (
            <li key={a.id} className={`act ${a.kind}`}>
              <span className="act-emoji">{w.emoji}</span>
              <span className="act-text">{activityText(a, w.name)}</span>
              <time>{timeAgo(a.created_at)}</time>
            </li>
          );
        })}
      </ol>
      {items.length > 4 && (
        <button className="btn link" onClick={() => setAll(!all)}>{all ? "Voir moins" : `Tout voir (${items.length})`}</button>
      )}
    </section>
  );
}

function PlayersSheet({ t, members, me, onClose, onPlayed }: {
  t: SharedTicket;
  members: { id: string; display_name: string; avatar_emoji: string; bookmaker: Book }[];
  me: string;
  onClose: () => void;
  onPlayed: (v: boolean) => void;
}) {
  const status = ticketSummary(t.shared_picks, "winamax_fr").status;
  const mine = t.shared_stakes.find((s) => s.user_id === me);
  return (
    <Sheet title="Qui a joué ?" onClose={onClose}>
      <div className="row-btns" style={{ marginTop: 0, marginBottom: 12 }}>
        <button className={`btn ${mine?.played ? "primary" : ""}`} onClick={() => onPlayed(true)}><Icon name="check" /> Je l'ai joué</button>
        <button className={`btn ${mine?.played === false ? "primary" : ""}`} onClick={() => onPlayed(false)}><Icon name="x" /> Je ne joue pas</button>
      </div>
      <ul className="players">
        {members.map((m) => {
          const s = t.shared_stakes.find((x) => x.user_id === m.id);
          const mb = m.bookmaker ?? "winamax_fr";
          const odds = totalOdds(t.shared_picks, mb).total;
          const gain = s?.played && odds ? Number(s.stake) * odds : null;
          return (
            <li key={m.id} className={s?.played ? "yes" : s?.played === false ? "no" : ""}>
              <Avatar emoji={m.avatar_emoji} size={34} />
              <span className="grow">
                <b>{m.display_name}{m.id === me && " (moi)"}</b>
                <small className="muted">
                  {s?.played ? `Joué ${fmtEuros(Number(s.stake))} chez ${bookName(mb)}` : s?.played === false ? "Ne joue pas" : "Pas encore répondu"}
                </small>
              </span>
              {gain !== null && (
                <b className={`pl-gain s-${status}`}>{status === "lost" ? "Perdu" : fmtEuros(gain, 2)}</b>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

function StakeStepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [v, setV] = useState(value);
  const [editing, setEditing] = useState(false);
  const timer = useRef<number>();
  const commit = (n: number) => {
    const val = Math.max(0, Math.min(100000, Math.round(n * 100) / 100));
    setV(val);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(val), 600);
  };
  const step = v < 20 ? 1 : v < 100 ? 5 : 10;
  return (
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
