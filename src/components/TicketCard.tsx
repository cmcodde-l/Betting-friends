import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import type { OddsByBook, Selection, Ticket } from "../lib/types";
import {
  BOOKS, FINAL, fmtEuros, fmtKickoff, fmtOdds, isLive, kindLabel, liveText, lostByOne, REACTIONS, selState, STATUS_LABEL, timeAgo,
  totalsByBook,
} from "../lib/format";
import { Avatar, useToast } from "./ui";
import { useUserId } from "../lib/auth";

type Props = {
  ticket: Ticket;
  names: Map<string, { name: string; emoji: string }>;
  onChanged?: () => void;
  link?: boolean;
  collectiveTitle?: string;
};

// « Winamax 1,95 · Betclic 1,92 » (la meilleure en vert)
export function BookOdds({ odds }: { odds?: OddsByBook | Partial<Record<string, number>> | null }) {
  const list = BOOKS.filter((b) => odds?.[b.key]).map((b) => ({ ...b, v: odds![b.key] as number }));
  if (list.length === 0) return null;
  const best = Math.max(...list.map((x) => x.v));
  return (
    <span className="book-odds">
      {list.map((x, i) => (
        <span key={x.key}>
          {i > 0 && " · "}
          {x.name} <b className={list.length > 1 && x.v === best ? "best" : ""}>{fmtOdds(x.v)}</b>
        </span>
      ))}
    </span>
  );
}

export function SelectionRow({ s, proposer }: { s: Selection; proposer?: string }) {
  const st = selState(s);
  const f = s.fixture;
  const live = liveText(f);
  return (
    <div className={`sel ${s.status}`}>
      <div className={`dot ${st.cls}`} title={st.text}>{st.icon}</div>
      <div className="what">
        <b>{s.label}</b>
        <span>
          {s.event_label}
          {!live && s.kickoff ? ` · ${fmtKickoff(s.kickoff)}` : ""}
          {!live && !s.kickoff && f ? ` · ${fmtKickoff(f.kickoff)}` : ""}
        </span>
        {s.odds_by_book && <BookOdds odds={s.odds_by_book} />}
        {proposer && <span className="by">proposé par {proposer}</span>}
      </div>
      <div className="right">
        <div className="odds">{fmtOdds(s.odds)}</div>
        {live && <div className={`score ${f && FINAL.includes(f.status) ? "fin" : ""}`}>{live}</div>}
      </div>
    </div>
  );
}

export default function TicketCard({ ticket: t, names, onChanged, link = true, collectiveTitle }: Props) {
  const me = useUserId();
  const toast = useToast();
  const sels = t.selections ?? [];
  const live = sels.some((s) => isLive(s.fixture) && s.status === "pending");
  const money = t.ticket_money;
  const stake = money?.stake ?? null;
  const payout = money?.payout ?? null;
  const reactions = t.ticket_reactions ?? [];
  const follows = t.ticket_follows ?? [];
  const myFollow = follows.find((f) => f.user_id === me)?.kind;
  const nbMsgs = t.messages?.[0]?.count ?? 0;
  const mine = t.user_id === me && !t.is_collective;
  const href = t.is_collective && t.collective_id ? `/g/${t.group_id}/c/${t.collective_id}` : `/g/${t.group_id}/t/${t.id}`;
  const author = t.is_collective
    ? { name: collectiveTitle ?? t.comment ?? "Ticket collectif", emoji: "🤝" }
    : names.get(t.user_id) ?? { name: t.author?.display_name ?? "?", emoji: t.author?.avatar_emoji ?? "⚽" };
  const players = (t.copies ?? []).map((c) => names.get(c.user_id)?.name ?? "?");

  async function toggleReaction(emoji: string) {
    const has = reactions.some((r) => r.user_id === me && r.emoji === emoji);
    const q = has
      ? supabase.from("ticket_reactions").delete().match({ ticket_id: t.id, user_id: me, emoji })
      : supabase.from("ticket_reactions").insert({ ticket_id: t.id, user_id: me, emoji });
    const { error } = await q;
    if (error) toast(error.message);
    onChanged?.();
  }

  async function setFollow(kind: "follow" | "fade") {
    const q = myFollow === kind
      ? supabase.from("ticket_follows").delete().match({ ticket_id: t.id, user_id: me })
      : supabase.from("ticket_follows").upsert({ ticket_id: t.id, user_id: me, kind });
    const { error } = await q;
    if (error) toast(error.message);
    onChanged?.();
  }

  const nFollow = follows.filter((f) => f.kind === "follow").length;
  const nFade = follows.filter((f) => f.kind === "fade").length;

  const head = (
    <>
      <div className="ticket-head">
        <Avatar emoji={author.emoji} />
        <div className="who">
          <b>{author.name}</b>
          <span>
            {t.is_collective ? "Ticket collectif" : kindLabel(t)}
            {t.bookmaker ? ` · ${t.bookmaker}` : ""} · {timeAgo(t.created_at)}
          </span>
        </div>
        {live ? <span className="pill live">Live</span> : <span className={`pill ${t.status}`}>{STATUS_LABEL[t.status]}</span>}
      </div>
      {t.comment && !t.is_collective && <div className="ticket-comment">{t.comment}</div>}
      <div className="sels">
        {sels.map((s) => (
          <SelectionRow key={s.id} s={s} proposer={t.is_collective && s.proposed_by ? names.get(s.proposed_by)?.name : undefined} />
        ))}
      </div>
      <div className="perfo"><i /></div>
      <div className="ticket-total">
        <div>
          <div className="label">Cote totale</div>
          <div className="big">{fmtOdds(t.total_odds)}</div>
          <BookOdds odds={totalsByBook(sels)} />
        </div>
        {stake !== null && (
          <div className="money">
            Mise <b>{fmtEuros(stake)}</b>
            <br />
            {t.status === "pending" ? (
              <>Gain possible <b>{t.total_odds ? fmtEuros(stake * Number(t.total_odds)) : "–"}</b></>
            ) : payout !== null ? (
              <>Bilan <b>{fmtEuros(payout - stake, true)}</b></>
            ) : null}
          </div>
        )}
      </div>
      {players.length > 0 && (
        <div className="players">
          🎟️ Joué aussi par <b>{players.join(", ")}</b>
        </div>
      )}
      {lostByOne(t) && <div className="stamp">À une sélection…</div>}
    </>
  );

  return (
    <article className={`ticket ${t.status} ${t.is_collective ? "collective" : ""}`}>
      {link ? <Link to={href}>{head}</Link> : head}
      <div className="ticket-actions">
        {REACTIONS.map((e) => {
          const n = reactions.filter((r) => r.emoji === e).length;
          const on = reactions.some((r) => r.emoji === e && r.user_id === me);
          return (
            <button key={e} className={`react ${on ? "on" : ""}`} onClick={() => toggleReaction(e)} aria-label={`Réagir ${e}`}>
              {e}
              {n > 0 && <b>{n}</b>}
            </button>
          );
        })}
        <span className="spacer" />
        {!mine && !t.is_collective && (
          <>
            <button className={`react ${myFollow === "follow" ? "on" : ""}`} onClick={() => setFollow("follow")}>
              👍 <b>{nFollow || ""}</b>
            </button>
            <button className={`react ${myFollow === "fade" ? "on" : ""}`} onClick={() => setFollow("fade")}>
              👎 <b>{nFade || ""}</b>
            </button>
          </>
        )}
        {mine && (nFollow > 0 || nFade > 0) && (
          <span className="small muted">👍 {nFollow} · 👎 {nFade}</span>
        )}
        {link && (
          <Link to={href} className="react">
            💬 <b>{nbMsgs || ""}</b>
          </Link>
        )}
      </div>
    </article>
  );
}
