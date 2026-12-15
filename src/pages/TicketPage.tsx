import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { loadActivity, loadTicket, seenSwipeHint, useRealtime } from "../lib/data";
import {
  BOOKS, untracked, bookName, errorText, fmtEuros, fmtOdds, isOneX2, oddOf, OUTCOMES, pickOdd, outcomeShort, parseScore, pickLabel, pickOutlook, STATUS_LABEL, started,
  ticketSummary, timeAgo, totalOdds, whenShort,
} from "../lib/format";
import { type BriefEntry, useBriefs } from "../lib/briefs";
import type { Activity, Book, MatchEvent, Outcome, SharedTicket, TicketPick } from "../lib/types";
import { Avatar, BookBadge, Crumbs, Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import { type SwipeAction, SwipeRow } from "../components/SwipeRow";
import { MatchPicker } from "../components/MatchPicker";
import { MatchInfo } from "../components/MatchInfo";
import { finalOutcome, forecast } from "../lib/liveModel";
import { isLive, LiveBoard } from "../components/LiveBoard";
import { Chat } from "../components/Chat";
import { useGroup } from "./GroupLayout";

type Who = (id: string | null | undefined) => { name: string; emoji: string; color: string | null; book: Book };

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
  const [typing, setTyping] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"menu" | "rename" | "delete" | "book" | "players" | null>(null);
  const [chatCount, setChatCount] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const briefs = useBriefs(t?.shared_picks ?? []);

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
  const summary = ticketSummary(picks, book, now, t.imported);
  const locked = summary.status !== "open" && summary.status !== "empty";
  const owner = who(t.created_by);
  const canEdit = t.mode !== "closed" || t.created_by === me; // ticket fermé : seul le créateur choisit les matchs
  const liveCount = picks.filter(isLive).length;
  // Ticket verrouillé : en direct d'abord, puis à venir, puis terminés
  // (les matchs en direct sont déjà dans le suivi en haut)
  const shownPicks = locked
    ? picks.filter((p) => !isLive(p)).sort((a, b) => {
        const r = (p: TicketPick) => (isLive(p) ? 0 : p.result === "pending" ? 1 : 2);
        return r(a) - r(b) || Date.parse(a.kickoff) - Date.parse(b.kickoff);
      })
    : picks;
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
    if (p.pick === o || locked || !canEdit) return;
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

  async function setBook(b: Book) {
    const { error } = await supabase.from("profiles").update({ bookmaker: b }).eq("id", me);
    if (error) return toast(errorText(error));
    await refreshProfile();
    setSheet(null);
    toast(`Cotes ${bookName(b)} affichées`);
  }

  async function setMode(mode: "open" | "closed") {
    setT((cur) => cur && { ...cur, mode });
    setSheet(null);
    const { error } = await supabase.from("shared_tickets").update({ mode }).eq("id", t!.id);
    if (error) toast(errorText(error));
    else toast(mode === "closed" ? "Ticket fermé : toi seul choisis les matchs" : "Ticket participatif : tout le monde peut modifier les matchs");
    load();
  }

  const stake = mine ? Number(mine.stake) : Number(profile?.default_stake ?? 10);
  const gainLabel = summary.status === "won" ? "Gagné" : summary.status === "lost" ? "Perdu" : "Gain potentiel";
  const showHint = picks.length > 0 && !locked && !seenSwipeHint();
  const lastEdit = (p: TicketPick) => activity.find((a) => a.pick_id === p.id && (a.kind === "change" || a.kind === "replace"));

  return (
    <div className={`screen ticket-screen ${typing && tab === "chat" ? "typing" : ""}`}>
      <Crumbs items={[{ label: "Mes groupes", to: "/" }, { label: group.name, to: `/g/${group.id}` }, { label: "Ticket" }]} />
      <header className="bar">
        <Link to={`/g/${group.id}`} className="icon-btn" aria-label="Retour aux tickets"><Icon name="back" /></Link>
        <button className="bar-h1 as-btn" onClick={() => canEdit && setSheet("rename")} aria-label={canEdit ? "Renommer le ticket" : t.title}>
          <span className="ellipsis">{t.title}</span>
          <span className={`pill s-${liveCount > 0 ? "live" : summary.status}`}>
            {liveCount > 0 ? <span className="live-dot" /> : summary.status === "locked" && <Icon name="lock" size={12} />}
            {liveCount > 0 ? "En direct" : STATUS_LABEL[summary.status]}
          </span>
        </button>
        <button className="icon-btn" onClick={() => setSheet("menu")} aria-label="Plus d'actions"><Icon name="more" /></button>
      </header>

      <section className={`slip st-${summary.status} ${tab === "chat" ? "compact" : ""}`} aria-label="Résumé du ticket">
        <div className="slip-top">
          <button className="slip-fig odds" onClick={() => setSheet("book")} aria-label={`Cote totale chez ${bookName(book)}, changer de bookmaker`}>
            <small><BookBadge book={book} size={16} /> Cote {bookName(book)}</small>
            <Big text={fmtOdds(summary.total)} />
          </button>
          <div className="slip-fig gain">
            <small>{gainLabel}</small>
            <Big text={summary.total ? fmtEuros(stake * summary.total, 2) : "–"} />
          </div>
        </div>
        <div className="slip-mid">
          <div className="stake-wrap">
            <small>Ma mise{!mine && " (par défaut)"}</small>
            <StakeStepper key={t.id} value={stake} onChange={(v) => saveStake({ stake: v })} />
          </div>
          <button className={`played ${mine?.played ? "on" : ""}`} onClick={() => saveStake({ played: !mine?.played })} aria-pressed={!!mine?.played}>
            <Icon name={mine?.played ? "check" : "plus"} size={15} /> {mine?.played ? "Joué" : "J'ai joué"}
          </button>
          <button className="players-btn" onClick={() => setSheet("players")} aria-label="Qui a joué le ticket">
            <b>{players.length}/{members.length}</b> ont joué <Icon name="chev" size={14} />
          </button>
        </div>
        <p className="slip-note">
          <span className={`mode-chip ${t.mode}`}>
            <Icon name={t.mode === "closed" ? "lock" : "users"} size={12} />
            {t.imported ? `Importé : ${owner.name}` : t.mode === "closed" ? `Fermé : ${owner.name}` : "Participatif"}
          </span>
          {summary.status === "open" && summary.lockAt
            ? <>Se verrouille {whenShort(new Date(summary.lockAt).toISOString()).toLowerCase()}, 5 min avant le 1er match.</>
            : summary.status === "locked"
              ? <><Icon name="lock" size={12} /> Verrouillé.</>
              : summary.status === "empty" ? (canEdit ? "Ajoute des matchs : le ticket se verrouille 5 min avant le premier." : `${owner.name} n'a pas encore ajouté de match.`)
              : null}
          {summary.missing > 0 && ` ${summary.missing} match${summary.missing > 1 ? "s" : ""} sans cote chez ${bookName(book)}.`}
        </p>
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
            {locked && picks.some((p) => !untracked(p)) && <LiveBoard picks={picks.filter((p) => !untracked(p))} book={book} briefs={briefs} onOpen={setInfo} />}
            {locked && shownPicks.length > 0 && liveCount > 0 && <h3 className="list-h">Les autres matchs</h3>}
            {picks.length === 0 ? (
              <div className="empty small">
                <p>{canEdit ? (t.mode === "closed" ? "Ce ticket est vide. Ajoute des matchs : les autres pourront voter, miser et en discuter." : "Ce ticket est vide. Ajoute des matchs : tes potes pourront les changer ou en ajouter.") : `Ce ticket est vide. ${owner.name} choisit les matchs.`}</p>
              </div>
            ) : (
              <ul className="pick-list">
                {shownPicks.map((p) => (
                  <li key={p.id}>
                    <PickRow
                      p={p}
                      book={book}
                      me={me}
                      who={who}
                      showBy={t.mode !== "closed" && !t.imported}
                      edit={lastEdit(p)}
                      locked={locked}
                      canEdit={canEdit}
                      brief={briefs.get(p.event_id)}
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
            {showHint && canEdit && (
              <p className="hint" onClick={() => seenSwipeHint(true)}>
                Touche un match pour son analyse, 1, N ou 2 pour changer le choix. Touche ✕ pour retirer un match.
              </p>
            )}
            <ActivityList items={activity} who={who} />
          </main>
          <footer className="dock">
            {locked ? (
              <p className={`dock-state s-${summary.status}`}>
                {summary.status === "won" ? "Ticket gagné 🎉" : summary.status === "lost" ? "Ticket perdu" : liveCount > 0 ? `${liveCount} match${liveCount > 1 ? "s" : ""} en direct` : "Ticket verrouillé : place au match !"}
                {players.length > 0 && <small> Joué par {players.length} pote{players.length > 1 ? "s" : ""}</small>}
              </p>
            ) : canEdit ? (
              <button className="btn primary block big" onClick={() => setPicker({})}>
                <Icon name="plus" /> Ajouter un match
              </button>
            ) : (
              <p className="dock-state"><span><Icon name="lock" size={14} /> Ticket fermé</span><small>{owner.name} choisit les matchs. Toi, tu votes, tu mises et tu discutes.</small></p>
            )}
          </footer>
        </>
      ) : (
        <Chat ticketId={t.id} me={me} who={who} onCount={setChatCount} onTyping={setTyping} />
      )}

      {picker && !locked && canEdit && (
        <MatchPicker
          book={book}
          chosen={chosen}
          replacing={picker.replace ? `${picker.replace.home} – ${picker.replace.away}` : null}
          onPick={onPick}
          onClose={() => setPicker(null)}
        />
      )}
      {info && (
        <MatchInfo
          match={{ event_id: info.event_id, home: info.home, away: info.away, league: info.league, country: info.country, kickoff: info.kickoff, status: info.status, score: info.score, minute: info.minute }}
          current={info.pick}
          locked={locked}
          live={forecast(info, book)}
          onReplace={canEdit ? () => setPicker({ replace: info }) : undefined}
          onRemove={canEdit ? () => removePick(info) : undefined}
          onClose={() => setInfo(null)}
        />
      )}

      {sheet === "players" && <PlayersSheet t={t} members={members} me={me} onClose={() => setSheet(null)} onPlayed={(v) => saveStake({ played: v })} />}
      {sheet === "menu" && (
        <Sheet title="Ticket" onClose={() => setSheet(null)}>
          <div className="menu">
            {canEdit && <button onClick={() => setSheet("rename")}><Icon name="pen" /> Renommer</button>}
            {t.created_by === me && !locked && (
              t.mode === "closed"
                ? <button onClick={() => setMode("open")}><Icon name="users" /> Passer en participatif <span className="muted">tout le monde modifie</span></button>
                : <button onClick={() => setMode("closed")}><Icon name="lock" /> Fermer le ticket <span className="muted">toi seul modifies</span></button>
            )}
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
        <Sheet title="Supprimer ce ticket ?" onClose={() => setSheet(null)} top>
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

// Gros chiffre qui rétrécit quand il s'allonge (pas de chevauchement)
function Big({ text }: { text: string }) {
  const n = text.length;
  return <b style={{ fontSize: n <= 7 ? 32 : n <= 9 ? 28 : n <= 12 ? 24 : 20 }}>{text}</b>;
}

function pickState(p: TicketPick): { text: string; cls: string } {
  if (p.result === "won") return { text: `Gagné${p.score ? ` ${p.score}` : ""}`, cls: "won" };
  if (p.result === "lost") return { text: `Perdu${p.score ? ` ${p.score}` : ""}`, cls: "lost" };
  if (p.result === "void") return { text: "Remboursé", cls: "" };
  if (p.status === "live") return { text: `En direct${p.minute ? ` ${p.minute}'` : ""}${p.score ? ` ${p.score}` : ""}`, cls: "live" };
  if (p.status === "ended") return { text: `Terminé${p.score ? ` ${p.score}` : ""}`, cls: "" };
  if (started(p.kickoff) && !untracked(p)) return { text: "Commencé", cls: "live" };
  return { text: whenShort(p.kickoff), cls: "" };
}

function PickRow({ p, book, me, who, showBy, edit, locked, canEdit, brief, open, onOpenChange, onChange, onReplace, onRemove, onResult, onVote, onInfo }: {
  p: TicketPick;
  book: Book;
  me: string;
  who: Who;
  showBy: boolean;
  edit?: Activity;
  locked: boolean;
  canEdit: boolean;
  brief?: BriefEntry;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChange: (o: Outcome) => void;
  onReplace: () => void;
  onRemove: () => void;
  onResult: (r: TicketPick["result"]) => void;
  onVote: (v: 1 | -1) => void;
  onInfo: () => void;
}) {
  const fin = finalOutcome(p);
  const st = pickState(p);
  const begun = started(p.kickoff);
  const outlook = pickOutlook(p);
  const sc = p.status === "live" || p.status === "ended" || p.result !== "pending" ? parseScore(p.score) : null;
  const actions: SwipeAction[] = !locked
    ? canEdit
      ? [
          { label: "Remplacer", icon: "swap", tone: "ink", onClick: onReplace },
          { label: "Retirer", icon: "trash", tone: "danger", onClick: onRemove },
        ]
      : []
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

  const canRemove = !locked && canEdit;
  const [confirmRm, setConfirmRm] = useState(false);
  return (
    <>
    <SwipeRow actions={[]} open={open} onOpenChange={onOpenChange}>
      <div className={`pick-row ${canRemove ? "has-rm" : ""} res-${p.result} ${st.cls === "live" ? "live" : ""} ${outlook ? `out-${outlook}` : ""}`}>
        {canRemove && <button className="pr-rm" onClick={() => setConfirmRm(true)} aria-label={`Retirer ${p.home} – ${p.away}`}><Icon name="x" size={14} /></button>}
        <button className="pr-info" onClick={onInfo} aria-label={`Infos sur ${p.home} – ${p.away}`}>
          <span className="pr-meta">
            <span className={`pr-when ${st.cls}`}>{st.text}</span>
            {p.league && <span className="pr-league">{p.league}</span>}
          </span>
          <span className="pr-teams">
            <span className={p.pick === "1" ? "chosen" : ""}><em>{p.home}</em>{sc && <b>{sc[0]}</b>}</span>
            <span className={p.pick === "2" ? "chosen" : ""}><em>{p.away}</em>{sc && <b>{sc[1]}</b>}</span>
          </span>
        </button>
        {!isOneX2(p) || p.custom_odds != null ? (
          <div className="odds3 bet-one" aria-label={`Pari : ${pickLabel(p)}`}>
            <span className="bet-label">{pickLabel(p)}</span>
            <b>{fmtOdds(pickOdd(p, book))}</b>
          </div>
        ) : (
        <div className="odds3" role="radiogroup" aria-label={`${p.home} – ${p.away}`}>
          {OUTCOMES.map((o) => (
            <button
              key={o}
              role="radio"
              aria-checked={p.pick === o}
              className={`odd ${p.pick === o ? "on" : ""}`}
              disabled={(locked || !canEdit) && p.pick !== o}
              onClick={() => onChange(o)}
            >
              <small>{outcomeShort(o)}</small>
              <b>{fmtOdds(oddOf(p.odds, book, o))}</b>
            </button>
          ))}
        </div>
        )}
        <div className="pr-foot">
          <span className="pr-by">
            {showBy ? editText ?? `${by.name} : ${pickLabel(p)}` : ""}
          </span>
          {brief?.state === "loading" && <span className="brief-chip wait" aria-label="Analyse en cours"><Icon name="spark" size={12} /></span>}
          {brief?.state === "ok" && isOneX2(p) && (
            <button className={`brief-chip ${brief.brief.pick === p.pick ? "same" : "diff"} ${fin ? (fin === brief.brief.pick ? "right" : "wrong") : ""}`} onClick={onInfo} aria-label={brief.brief.pick === p.pick ? "L'analyse Betsy est du même avis" : "L'analyse Betsy préfère un autre choix"}>
              <Icon name="spark" size={12} /> {outcomeShort(brief.brief.pick)}{fin ? (fin === brief.brief.pick ? " ✓" : " ✗") : ""}
            </button>
          )}
          <span className="votes">
            <button className={myVote === 1 ? "on" : ""} onClick={() => onVote(1)} aria-pressed={myVote === 1} aria-label="J'aime ce choix"><Icon name="up" size={14} />{up > 0 && <b>{up}</b>}</button>
            <button className={myVote === -1 ? "on down" : ""} onClick={() => onVote(-1)} aria-pressed={myVote === -1} aria-label="Je n'aime pas ce choix"><Icon name="down" size={14} />{down > 0 && <b>{down}</b>}</button>
          </span>
        </div>
      </div>
    </SwipeRow>
    {confirmRm && (
      <Sheet title="Retirer ce match ?" onClose={() => setConfirmRm(false)} top>
        <p className="muted" style={{ marginBottom: 14 }}>« {p.home} – {p.away} » sera retiré du ticket pour tout le groupe.</p>
        <div className="row-btns">
          <button className="btn" onClick={() => setConfirmRm(false)}>Annuler</button>
          <button className="btn danger" onClick={() => { setConfirmRm(false); onRemove(); }}><Icon name="trash" size={18} /> Retirer</button>
        </div>
      </Sheet>
    )}
    </>
  );
}

function activityText(a: Activity, name: string): string {
  const pick = (o?: Outcome) => (o === "X" ? "nul" : o ?? "");
  switch (a.kind) {
    case "add": return `${name} a ajouté ${a.label} (${a.detail.bet || pick(a.detail.pick)})`;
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
          const w = a.actor ? who(a.actor) : { name: "Résultat" };
          const tone = a.kind === "result" ? (a.detail.result === "won" ? "won" : "lost") : a.kind;
          const icon = a.kind === "add" ? "plus" : a.kind === "change" ? "pen" : a.kind === "replace" ? "swap" : a.kind === "remove" ? "trash" : a.detail.result === "won" ? "check" : "x";
          return (
            <li key={a.id} className={`act ${a.kind}`}>
              <span className={`act-ico ${tone}`}><Icon name={icon} size={14} /></span>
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
  members: { id: string; display_name: string; avatar_emoji: string; avatar_color?: string | null; bookmaker: Book }[];
  me: string;
  onClose: () => void;
  onPlayed: (v: boolean) => void;
}) {
  const status = ticketSummary(t.shared_picks, "winamax_fr", Date.now(), t.imported).status;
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
              <Avatar emoji={m.avatar_emoji} color={m.avatar_color} size={34} />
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
    <Sheet title="Nom du ticket" onClose={onClose} top>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSave(v.trim()); }}>
        <input className="input" value={v} maxLength={60} onChange={(e) => setV(e.target.value)} aria-label="Nom du ticket" />
        <button className="btn primary block" style={{ marginTop: 12 }} disabled={!v.trim()}>Enregistrer</button>
      </form>
    </Sheet>
  );
}
