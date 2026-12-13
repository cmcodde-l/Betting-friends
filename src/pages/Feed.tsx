import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { loadFeed, useRealtime } from "../lib/data";
import { supabase } from "../lib/supabase";
import type { Collective, Ticket } from "../lib/types";
import { countdown, errorText, isLive } from "../lib/format";
import TicketCard from "../components/TicketCard";
import { Empty, Loading, TopBar, useToast } from "../components/ui";
import { GroupHeaderRight, useGroup } from "./GroupLayout";

export function InviteButton() {
  const { group } = useGroup();
  const toast = useToast();
  async function share() {
    const url = `${location.origin}${import.meta.env.BASE_URL}rejoindre/${group.invite_code}`;
    const text = `Rejoins « ${group.name} » sur App-pari pour partager nos paris 🎟️`;
    try {
      if (navigator.share) await navigator.share({ title: "App-pari", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast("Lien d'invitation copié 📋");
      }
    } catch {
      /* partage annulé */
    }
  }
  return (
    <button className="iconbtn" onClick={share} aria-label="Inviter des potes">
      👥
    </button>
  );
}

export default function Feed() {
  const { group, names, members } = useGroup();
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [open, setOpen] = useState<Collective[]>([]);
  const [filter, setFilter] = useState<"all" | "live" | "pending" | "settled">("all");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, { data: cols }] = await Promise.all([
        loadFeed(group.id),
        supabase.from("collective_tickets").select("*").eq("group_id", group.id).eq("status", "open").order("deadline"),
      ]);
      setTickets(list);
      setOpen((cols ?? []) as Collective[]);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [group.id]);

  useEffect(() => {
    load();
  }, [load]);

  const fixtureIds = useMemo(
    () => [...new Set((tickets ?? []).flatMap((t) => (t.selections ?? []).filter((s) => s.status === "pending" && s.fixture_id).map((s) => s.fixture_id)))].slice(0, 100),
    [tickets],
  );
  const anyLive = (tickets ?? []).some((t) => t.selections?.some((s) => isLive(s.fixture)));

  useRealtime(
    `feed-${group.id}-${fixtureIds.join(",")}`,
    [
      { table: "tickets", filter: `group_id=eq.${group.id}` },
      { table: "selections" },
      { table: "ticket_reactions" },
      { table: "ticket_follows" },
      { table: "messages", filter: `group_id=eq.${group.id}`, event: "INSERT" },
      { table: "collective_tickets", filter: `group_id=eq.${group.id}` },
      ...(fixtureIds.length ? [{ table: "fixtures", filter: `id=in.(${fixtureIds.join(",")})`, event: "UPDATE" as const }] : []),
    ],
    load,
  );

  // Filet de sécurité pendant les matchs : rafraîchit toutes les 45 s
  useEffect(() => {
    if (!anyLive) return;
    const t = window.setInterval(load, 45000);
    return () => window.clearInterval(t);
  }, [anyLive, load]);

  const shown = (tickets ?? []).filter((t) => {
    if (filter === "live") return t.status === "pending" && t.selections?.some((s) => isLive(s.fixture));
    if (filter === "pending") return t.status === "pending";
    if (filter === "settled") return t.status !== "pending";
    return true;
  });

  return (
    <>
      <TopBar title={group.name} sub={`${members.length} membre${members.length > 1 ? "s" : ""} · Le fil`} right={<><InviteButton /><GroupHeaderRight /></>} />
      <main className="content">
        {open.map((c) => (
          <Link key={c.id} to={`/g/${group.id}/c/${c.id}`} className="list-item" style={{ borderColor: "rgba(198,255,61,.45)" }}>
            <div className="avatar">🤝</div>
            <div className="grow">
              <b>{c.title}</b>
              <span className="small muted">Collectif ouvert · propose ta sélection (encore {countdown(c.deadline)})</span>
            </div>
            <span className="muted">›</span>
          </Link>
        ))}
        <div className="chips" style={{ margin: "4px 0 14px" }}>
          {([
            ["all", "Tout"],
            ["live", "🔴 En direct"],
            ["pending", "En cours"],
            ["settled", "Terminés"],
          ] as const).map(([k, l]) => (
            <button key={k} className={`chip ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
        {error && <div className="error">{error}</div>}
        {tickets === null ? (
          <Loading />
        ) : shown.length === 0 ? (
          filter === "all" ? (
            <Empty icon="🎟️" title="Le fil est vide">
              <p>Poste ton premier ticket avec le bouton + : une capture d'écran suffit.</p>
              {members.length < 2 && <p>Et invite ta bande avec 👥 en haut à droite.</p>}
            </Empty>
          ) : (
            <p className="muted center">Rien ici pour l'instant.</p>
          )
        ) : (
          shown.map((t) => <TicketCard key={t.id} ticket={t} names={names} onChanged={load} />)
        )}
        <p className="footer-note">Jouer comporte des risques. Besoin d'aide : 09 74 75 13 13 (appel non surtaxé).</p>
      </main>
    </>
  );
}
