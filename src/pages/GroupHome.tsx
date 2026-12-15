import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { loadTickets, rememberGroup, useRealtime } from "../lib/data";
import { errorText, fmtEuros, fmtOdds, STATUS_LABEL, type TicketStatus, ticketSummary, timeAgo, whenShort } from "../lib/format";
import type { Book, SharedTicket } from "../lib/types";
import { Avatar, BookBadge, Icon, Loading, Sheet, useToast } from "../components/ui";
import { isLive } from "../components/LiveBoard";
import { useSwipeNav } from "../lib/swipeNav";
import { InstallBanner } from "../components/Install";
import ImportTicket from "../components/ImportTicket";
import { useGroup } from "./GroupLayout";
import { notify } from "../lib/supabase";

export function inviteLink(code: string) {
  return `${location.origin}${import.meta.env.BASE_URL}rejoindre/${code}`;
}

export async function shareInvite(group: { name: string; invite_code: string }, toast: (m: string) => void) {
  const url = inviteLink(group.invite_code);
  const text = `Rejoins « ${group.name} » sur Betsy pour faire nos tickets ensemble`;
  try {
    if (navigator.share) return await navigator.share({ title: group.name, text, url });
    await navigator.clipboard.writeText(url);
    toast("Lien d'invitation copié");
  } catch {
    /* partage annulé */
  }
}

export default function GroupHome() {
  const { group, members, who } = useGroup();
  const { session, profile } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [tickets, setTickets] = useState<SharedTicket[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"new" | "import" | "people" | "leave" | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  // Glisser l'écran sur le côté ramène à la liste des groupes
  const toGroups = useCallback(() => nav("/"), [nav]);
  useSwipeNav(screen, toGroups);
  const [filter, setFilter] = useState<"all" | TicketStatus>(() => (sessionStorage.getItem("app-pari:filter") as any) || "all");
  const me = session!.user.id;
  const book = profile?.bookmaker ?? "winamax_fr";
  const withStatus = useMemo(() => (tickets ?? []).map((t) => ({ t, s: ticketSummary(t.shared_picks, book, Date.now(), t.imported) })), [tickets, book]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: withStatus.length };
    for (const x of withStatus) c[x.s.status] = (c[x.s.status] ?? 0) + 1;
    return c;
  }, [withStatus]);
  const shown = withStatus.filter((x) => filter === "all" || x.s.status === filter || (filter === "open" && x.s.status === "empty"));
  const pickFilter = (f: typeof filter) => {
    setFilter(f);
    sessionStorage.setItem("app-pari:filter", f);
  };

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

  async function create(mode: "open" | "closed") {
    setBusy(true);
    // Nom du ticket : la date, ex. « Lun. 14 déc. » (le créateur est affiché sur la carte)
    const date = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" });
    const title = `${date.charAt(0).toUpperCase()}${date.slice(1)}`;
    const { data, error } = await supabase.from("shared_tickets").insert({ group_id: group.id, created_by: me, title, mode }).select("id").single();
    setBusy(false);
    if (error) return toast(errorText(error));
    notify("shared_ticket", data.id);
    nav(`/g/${group.id}/t/${data.id}?ajouter=1`);
  }

  return (
    <div className="screen" ref={screen}>
      <header className="bar">
        <Link to="/" className="bar-title" aria-label="Retour à l'accueil et à mes groupes">
          <span className="name">{group.name}</span>
          <span className="chev" aria-hidden="true">▾</span>
        </Link>
        <Link to={`/g/${group.id}/classement`} className="icon-btn" aria-label="Classement du groupe"><Icon name="crown" /></Link>
        <button className="icon-btn people-btn" onClick={() => setSheet("people")} aria-label={`Participants (${members.length})`}><Icon name="users" /><span>{members.length}</span></button>
        <button className="icon-btn" onClick={() => shareInvite(group, toast)} aria-label="Inviter des potes"><Icon name="share" /></button>
        <Link to="/reglages" className="icon-btn" aria-label="Réglages"><Icon name="gear" size={22} /></Link>
      </header>

      <InstallBanner />
      {tickets && tickets.length > 0 && (
        <div className="filters" role="tablist" aria-label="Filtrer les tickets">
          {(["all", "open", "locked", "won", "lost"] as const).map((f) => {
            const n = f === "open" ? (counts.open ?? 0) + (counts.empty ?? 0) : counts[f] ?? 0;
            if (f !== "all" && n === 0 && filter !== f) return null;
            return (
              <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? "on" : ""} onClick={() => pickFilter(f)}>
                {f === "all" ? "Tous" : f === "open" ? "À venir" : f === "locked" ? "En cours" : f === "won" ? "Gagnés" : "Perdus"} <span>{n}</span>
              </button>
            );
          })}
        </div>
      )}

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
            {shown.map(({ t }) => <TicketCard key={t.id} t={t} me={me} book={book} who={who} />)}
            {shown.length === 0 && <li className="muted center" style={{ padding: 24 }}>Aucun ticket dans cette catégorie.</li>}
          </ul>
        )}
      </main>

      <footer className="dock">
        <button className="btn primary block big" onClick={() => setSheet("new")} disabled={busy}>
          <Icon name="plus" /> Nouveau ticket
        </button>
      </footer>

      {sheet === "new" && (
        <Sheet title="Nouveau ticket" onClose={() => setSheet(null)}>
          <p className="muted small" style={{ marginBottom: 12 }}>Dans les deux cas, le chat, les votes et les mises restent ouverts à tout le groupe.</p>
          <div className="mode-choice">
            <button onClick={() => { setSheet(null); create("open"); }} disabled={busy}>
              <span className="mc-ico"><Icon name="users" size={22} /></span>
              <span className="grow"><b>Participatif</b><small>Tout le monde ajoute, change et retire des matchs.</small></span>
              <Icon name="chev" size={18} />
            </button>
            <button onClick={() => { setSheet(null); create("closed"); }} disabled={busy}>
              <span className="mc-ico"><Icon name="lock" size={22} /></span>
              <span className="grow"><b>Fermé</b><small>Toi seul choisis les matchs. Les autres votent, misent et discutent.</small></span>
              <Icon name="chev" size={18} />
            </button>
            <button onClick={() => setSheet("import")} disabled={busy}>
              <span className="mc-ico"><Icon name="plus" size={22} /></span>
              <span className="grow"><b>Importer une capture</b><small>Recrée un ticket déjà joué chez ton bookmaker à partir de son image.</small></span>
              <Icon name="chev" size={18} />
            </button>
          </div>
        </Sheet>
      )}
      {sheet === "import" && <ImportTicket groupId={group.id} me={me} onClose={() => setSheet(null)} />}
      {sheet === "leave" && (
        <Sheet title={`Quitter « ${group.name} » ?`} onClose={() => setSheet(null)} top>
          <p className="muted">
            Tu ne verras plus ses tickets ni son chat, et tes mises dans ce groupe sont retirées. Les tickets que tu as créés restent pour les autres.
            {members.length <= 1 ? " Tu es le dernier membre : le groupe sera supprimé." : " Tu pourras revenir avec le code d'invitation."}
          </p>
          <div className="row-btns">
            <button className="btn ghost" onClick={() => setSheet(null)}>Annuler</button>
            <button className="btn danger" disabled={busy} onClick={async () => {
              setBusy(true);
              const { error } = await supabase.rpc("leave_group", { p_group: group.id });
              setBusy(false);
              if (error) return toast(errorText(error));
              rememberGroup("");
              toast(`Tu as quitté « ${group.name} »`);
              nav("/", { replace: true });
            }}>Quitter le groupe</button>
          </div>
        </Sheet>
      )}
      {sheet === "people" && (
        <Sheet title={`Participants (${members.length})`} onClose={() => setSheet(null)}>
          <ul className="players people">
            {members.map((m) => (
              <li key={m.id}>
                <Avatar emoji={m.avatar_emoji} color={m.avatar_color} size={38} />
                <span className="grow">
                  <b>{m.display_name}{m.id === me && " (moi)"}</b>
                  <small className="muted">{m.role === "admin" ? "Administrateur du groupe" : "Membre"}</small>
                </span>
                {m.role === "admin" && <span className="crown" title="Administrateur"><Icon name="crown" size={18} /></span>}
                <BookBadge book={(m.bookmaker ?? "winamax_fr") as Book} size={24} />
              </li>
            ))}
          </ul>
          <button className="btn link leave-link" onClick={() => setSheet("leave")}>Quitter le groupe</button>
          <div className="invite-box">
            <span className="muted small">Code d'invitation</span>
            <b className="code">{group.invite_code}</b>
            <button className="btn small primary" onClick={() => shareInvite(group, toast)}><Icon name="share" size={16} /> Inviter</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function TicketCard({ t, me, book, who }: { t: SharedTicket; me: string; book: any; who: (id: string) => { name: string; emoji: string; color: string | null } }) {
  const { profile } = useAuth();
  const s = ticketSummary(t.shared_picks, book, Date.now(), t.imported);
  const mine = t.shared_stakes.find((x) => x.user_id === me);
  const stake = mine ? Number(mine.stake) : Number(profile?.default_stake ?? 10);
  const players = t.shared_stakes.filter((x) => x.played);
  const done = t.shared_picks.filter((p) => p.result !== "pending").length;
  const msgs = t.messages?.[0]?.count ?? 0;
  const liveNow = s.status === "locked" ? t.shared_picks.filter(isLive).length : 0;
  const lockText = s.status === "open" && s.lockAt ? `Se verrouille ${whenShort(new Date(s.lockAt).toISOString()).toLowerCase()}`
    : s.status === "locked" ? `${done}/${t.shared_picks.length} match${t.shared_picks.length > 1 ? "s" : ""} terminé${done > 1 ? "s" : ""}` : "";
  const modeText = t.mode === "closed" ? `Fermé : ${t.created_by === me ? "toi seul choisis" : `${who(t.created_by).name} choisit`}` : "";
  return (
    <li>
      <Link to={`/g/${t.group_id}/t/${t.id}`} className={`ticket-card st-${s.status}`}>
        <div className="tc-top">
          <b className="tc-title">{t.title}</b>
          <span className={`pill s-${liveNow ? "live" : s.status}`}>{liveNow ? <span className="live-dot" /> : null}{liveNow ? "En direct" : STATUS_LABEL[s.status]}</span>
        </div>
        <p className="tc-meta">
          <span><Icon name="ball" size={14} /> {t.shared_picks.length} match{t.shared_picks.length > 1 ? "s" : ""}</span>
          <span><Icon name="users" size={14} /> {players.length} joueur{players.length > 1 ? "s" : ""}</span>
          <span className="tc-by"><Avatar emoji={who(t.created_by).emoji} color={who(t.created_by).color} size={18} /> {who(t.created_by).name}</span>
        </p>
        {(modeText || lockText) && (
          <p className="tc-lock">
            {t.mode === "closed" && <Icon name="lock" size={12} />}
            {[modeText, lockText].filter(Boolean).join(" · ")}
          </p>
        )}
        <div className="tc-figures">
          <span className="fig">
            <small><BookBadge book={book} size={14} /> Cote</small>
            <b>{fmtOdds(s.total)}</b>
          </span>
          <span className="fig">
            <small>{mine ? "Ma mise" : "Mise"}</small>
            <b>{fmtEuros(stake)}</b>
          </span>
          <span className="fig gain">
            <small>{s.status === "won" ? (mine?.played ? "J'ai gagné" : "Gagné") : s.status === "lost" ? "Perdu" : "Gain"}</small>
            <b>{s.total ? fmtEuros(stake * s.total, 2) : "–"}</b>
          </span>
        </div>
        <div className="tc-foot">
          <span className="muted tc-who">
            {players.length === 0 ? "Personne n'a encore joué" : `Joué par ${players.map((x) => who(x.user_id).name).join(", ")}`}
          </span>
          <span className="counts">
            {msgs > 0 && <span><Icon name="chat" size={15} /> {msgs}</span>}
            <span className="muted">{timeAgo(t.updated_at)}</span>
          </span>
        </div>
      </Link>
    </li>
  );
}
