import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { loadTickets, useRealtime } from "../lib/data";
import { errorText, fmtEuros, fmtOdds, ticketSummary, timeAgo } from "../lib/format";
import type { SharedTicket } from "../lib/types";
import { Avatar, BookBadge, Icon, Loading, useToast } from "../components/ui";
import { useGroup } from "./GroupLayout";
import { notify } from "../lib/supabase";

export function inviteLink(code: string) {
  return `${location.origin}${import.meta.env.BASE_URL}rejoindre/${code}`;
}

export async function shareInvite(group: { name: string; invite_code: string }, toast: (m: string) => void) {
  const url = inviteLink(group.invite_code);
  const text = `Rejoins « ${group.name} » sur App-pari pour faire nos tickets ensemble`;
  try {
    if (navigator.share) return await navigator.share({ title: group.name, text, url });
    await navigator.clipboard.writeText(url);
    toast("Lien d'invitation copié");
  } catch {
    /* partage annulé */
  }
}

export default function GroupHome() {
  const { group, who } = useGroup();
  const { session, profile } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [tickets, setTickets] = useState<SharedTicket[] | null>(null);
  const [busy, setBusy] = useState(false);
  const me = session!.user.id;
  const book = profile?.bookmaker ?? "winamax_fr";

  const load = useCallback(() => {
    loadTickets(group.id).then(setTickets).catch((e) => toast(errorText(e)));
  }, [group.id, toast]);
  useEffect(load, [load]);
  useRealtime(`home-${group.id}`, [
    { table: "shared_tickets", filter: `group_id=eq.${group.id}` },
    { table: "messages", filter: `group_id=eq.${group.id}`, event: "INSERT" },
    { table: "shared_stakes" },
    { table: "shared_reactions" },
  ], load);

  async function create() {
    setBusy(true);
    const title = `Ticket du ${new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric" })}`;
    const { data, error } = await supabase.from("shared_tickets").insert({ group_id: group.id, created_by: me, title }).select("id").single();
    setBusy(false);
    if (error) return toast(errorText(error));
    notify("shared_ticket", data.id);
    nav(`/g/${group.id}/t/${data.id}?ajouter=1`);
  }

  return (
    <div className="screen">
      <header className="bar">
        <Link to="/groupes" className="bar-title" aria-label="Changer de groupe">
          <span className="name">{group.name}</span>
          <span className="chev" aria-hidden="true">▾</span>
        </Link>
        <button className="icon-btn" onClick={() => shareInvite(group, toast)} aria-label="Inviter des potes"><Icon name="share" /></button>
        <Link to="/reglages" className="icon-btn" aria-label="Réglages"><Avatar emoji={profile?.avatar_emoji} size={34} /></Link>
      </header>

      <main className="scroll pad">
        {tickets === null ? (
          <Loading />
        ) : tickets.length === 0 ? (
          <div className="empty">
            <div className="empty-slip" aria-hidden="true">
              <span /><span /><span />
            </div>
            <h3>Aucun ticket pour l'instant</h3>
            <p>Crée le premier ticket, ajoute des matchs et fixe ta mise. Tes potes le voient et peuvent le compléter.</p>
            <button className="btn link" onClick={() => shareInvite(group, toast)}>Inviter des potes dans {group.name}</button>
          </div>
        ) : (
          <ul className="ticket-list">
            {tickets.map((t) => <TicketCard key={t.id} t={t} me={me} book={book} who={who} />)}
          </ul>
        )}
      </main>

      <footer className="dock">
        <button className="btn primary block big" onClick={create} disabled={busy}>
          <Icon name="plus" /> Nouveau ticket
        </button>
      </footer>
    </div>
  );
}

const STATUS = { empty: "Vide", open: "En cours", won: "Gagné", lost: "Perdu" };

function TicketCard({ t, me, book, who }: { t: SharedTicket; me: string; book: any; who: (id: string) => { name: string; emoji: string } }) {
  const { profile } = useAuth();
  const s = ticketSummary(t.shared_picks, book);
  const mine = t.shared_stakes.find((x) => x.user_id === me);
  const stake = mine ? Number(mine.stake) : Number(profile?.default_stake ?? 10);
  const hearts = t.shared_reactions.length;
  const msgs = t.messages?.[0]?.count ?? 0;
  const preview = t.shared_picks.map((p) => `${p.home} – ${p.away}`).join(", ");
  return (
    <li>
      <Link to={`/g/${t.group_id}/t/${t.id}`} className={`ticket-card st-${s.status}`}>
        <div className="tc-top">
          <b className="tc-title">{t.title}</b>
          <span className={`pill s-${s.status}`}>{STATUS[s.status]}</span>
        </div>
        <p className="tc-matches">{preview || "Ajoute le premier match"}</p>
        <div className="tc-figures">
          <span className="fig">
            <BookBadge book={book} size={18} />
            <small>Cote</small>
            <b>{fmtOdds(s.total)}</b>
          </span>
          <span className="fig">
            <small>{mine ? "Ma mise" : "Mise"}</small>
            <b>{fmtEuros(stake)}</b>
          </span>
          <span className="fig gain">
            <small>Gain</small>
            <b>{s.total ? fmtEuros(stake * s.total, 2) : "–"}</b>
          </span>
        </div>
        <div className="tc-foot">
          <span className="stackers">
            {t.shared_stakes.slice(0, 5).map((x) => <Avatar key={x.user_id} emoji={who(x.user_id).emoji} size={22} title={who(x.user_id).name} />)}
            <span className="muted">{t.shared_picks.length} match{t.shared_picks.length > 1 ? "s" : ""}</span>
          </span>
          <span className="counts">
            {hearts > 0 && <span>❤️ {hearts}</span>}
            {msgs > 0 && <span><Icon name="chat" size={15} /> {msgs}</span>}
            <span className="muted">{timeAgo(t.updated_at)}</span>
          </span>
        </div>
      </Link>
    </li>
  );
}
