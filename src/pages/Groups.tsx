import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { errorText, ticketSummary, timeAgo } from "../lib/format";
import { loadAllTickets, rememberGroup } from "../lib/data";
import { AVATAR_COLORS } from "../lib/format";
import type { Book, Group, SharedTicket } from "../lib/types";
import { Avatar, BookBadge, Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import { shareInvite } from "./GroupHome";

type GroupRow = Group & { n: number; role: string };
type Person = { id: string; display_name: string; avatar_emoji: string; avatar_color: string | null; bookmaker: Book; role: string };

// Appui long (≈ 0,45 s) sans bouger : ouvre le menu du groupe. Un appui court ouvre le groupe.
function useLongPress(onLong: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef({ x: 0, y: 0 });
  const fired = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fired.current = false;
      origin.current = { x: e.clientX, y: e.clientY };
      cancel();
      timer.current = window.setTimeout(() => {
        fired.current = true;
        try { navigator.vibrate?.(12); } catch { /* sans vibration */ }
        onLong();
      }, 450);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (timer.current && Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    // Le menu contextuel du navigateur (appui long sur un lien) est remplacé par le nôtre
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture: (e: React.MouseEvent) => {
      if (fired.current) {
        e.preventDefault();
        e.stopPropagation();
        fired.current = false;
      }
    },
  };
}

function GroupCard({ g, info, onLong, onOpen }: { g: GroupRow; info?: { open: number; last: string | null }; onLong: () => void; onOpen: () => void }) {
  const press = useLongPress(onLong);
  return (
    <Link to={`/g/${g.id}`} draggable={false} className="group-row" onClick={onOpen} {...press}>
      <span className="g-ico" style={{ background: tint(g.name) }} aria-hidden="true">{initials(g.name)}</span>
      <span className="grow">
        <b>{g.name}</b>
        <small className="muted">
          {g.n} membre{g.n > 1 ? "s" : ""}
          {info?.last ? ` · actif ${timeAgo(info.last)}` : ""}
        </small>
      </span>
      {info?.open ? <span className="pill s-open">{info.open} à venir</span> : null}
      <Icon name="chev" size={18} />
    </Link>
  );
}

const tint = (name: string) => AVATAR_COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();

// Page d'accueil : ce qui se passe maintenant, ce qu'il reste à jouer, mon bilan, puis mes groupes.
// Pas de glissement latéral ici : c'est le point de départ de l'app.
export default function Home() {
  const { session, profile } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const me = session!.user.id;
  const book = profile?.bookmaker ?? "winamax_fr";
  const [groups, setGroups] = useState<GroupRow[] | null>(null);
  const [tickets, setTickets] = useState<SharedTicket[] | null>(null);
  const [mode, setMode] = useState<"create" | "join">("create");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(params.get("erreur") ? "Ce lien d'invitation ne marche pas." : null);
  const [menu, setMenu] = useState<GroupRow | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [leaving, setLeaving] = useState<GroupRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => {
    supabase
      .from("group_members")
      .select("role, groups(*, group_members(count))")
      .eq("user_id", me)
      .then(({ data }) => {
        setGroups(((data ?? []) as any[]).filter((r) => r.groups).map((r) => ({ ...r.groups, role: r.role, n: r.groups.group_members?.[0]?.count ?? 1 })));
      });
    loadAllTickets().then(setTickets).catch(() => setTickets([]));
  }, [me]);
  useEffect(load, [load]);
  useEffect(() => {
    const t = window.setInterval(() => {
      setNow(Date.now());
      load();
    }, 30000);
    return () => window.clearInterval(t);
  }, [load]);

  const byGroup = useMemo(() => {
    const m = new Map<string, { open: number; last: string | null }>();
    for (const t of tickets ?? []) {
      const st = ticketSummary(t.shared_picks, book, now, t.imported).status;
      const e = m.get(t.group_id) ?? { open: 0, last: null };
      if (st === "open" || st === "empty") e.open++;
      if (!e.last || t.updated_at > e.last) e.last = t.updated_at;
      m.set(t.group_id, e);
    }
    return m;
  }, [tickets, book, now]);

  // Membres du groupe dont on ouvre le menu
  useEffect(() => {
    setPeople(null);
    if (!menu) return;
    let alive = true;
    supabase
      .from("group_members")
      .select("role, profiles(id, display_name, avatar_emoji, avatar_color, bookmaker)")
      .eq("group_id", menu.id)
      .then(({ data }) => alive && setPeople(((data ?? []) as any[]).filter((r) => r.profiles).map((r) => ({ ...r.profiles, role: r.role }))));
    return () => {
      alive = false;
    };
  }, [menu]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === "create") {
      const { data, error } = await supabase.rpc("create_group", { p_name: value.trim() });
      if (error) return setError(errorText(error));
      nav(`/g/${(data as Group).id}`);
    } else {
      const { data, error } = await supabase.rpc("join_group", { p_code: value.trim().toUpperCase() });
      if (error) return setError(errorText(error));
      nav(`/g/${data}`);
    }
  }

  async function leave(g: GroupRow) {
    setBusy(true);
    const { error } = await supabase.rpc("leave_group", { p_group: g.id });
    setBusy(false);
    setLeaving(null);
    setMenu(null);
    if (error) return toast(errorText(error));
    rememberGroup("");
    toast(`Tu as quitté « ${g.name} »`);
    load();
  }

  const day = new Date(now).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });
  const first = (profile?.display_name ?? "").split(" ")[0];

  return (
    <div className="screen home">
      <header className="bar home-bar">
        <Link to="/reglages" className="me-chip" aria-label="Mon profil et mes réglages">
          <Avatar emoji={profile?.avatar_emoji} color={profile?.avatar_color} size={42} />
        </Link>
        <div className="grow home-hello">
          <b>Salut {first || "toi"}</b>
          <small>{day.charAt(0).toUpperCase() + day.slice(1)}</small>
        </div>
        <Link to="/reglages" className="icon-btn" aria-label="Mon compte"><Icon name="user" size={22} /></Link>
      </header>

      <main className="scroll pad">
        {groups === null ? (
          <Loading />
        ) : (
          <>
            <Link to="/pronos" className="pronos-card">
              <span className="mc-ico"><Icon name="spark" size={22} /></span>
              <span className="grow"><b>Mes pronos</b><small>Les pronostics de Betsy, leur réussite et ce qu'elle apprend de ses erreurs.</small></span>
              <Icon name="chev" size={18} />
            </Link>

            <section className="home-sec">
              <h2 className="sec-h">Mes groupes</h2>
              {groups.length === 0 ? (
                <p className="lead">Crée le groupe de ta bande et envoie-leur le lien. Ou entre le code reçu d'un pote.</p>
              ) : (
                <>
                  <ul className="group-list">
                    {groups.map((g) => (
                      <li key={g.id}>
                        <GroupCard g={g} info={byGroup.get(g.id)} onLong={() => setMenu(g)} onOpen={() => rememberGroup(g.id)} />
                      </li>
                    ))}
                  </ul>
                  <p className="hint left">Appui long sur un groupe : membres, partage, quitter.</p>
                </>
              )}
            </section>

            <section className="set-card">
              <Segmented value={mode} onChange={(m) => { setMode(m); setValue(""); setError(null); }} options={[{ value: "create", label: "Créer un groupe" }, { value: "join", label: "Rejoindre" }]} />
              <form onSubmit={submit} className="inline-field" style={{ marginTop: 12 }}>
                <input
                  className="input"
                  placeholder={mode === "create" ? "Nom du groupe" : "Code d'invitation"}
                  value={value}
                  onChange={(e) => setValue(mode === "join" ? e.target.value.toUpperCase() : e.target.value)}
                  maxLength={mode === "create" ? 40 : 12}
                  required
                  aria-label={mode === "create" ? "Nom du groupe" : "Code d'invitation"}
                />
                <button className="btn primary">{mode === "create" ? "Créer" : "Rejoindre"}</button>
              </form>
              {error && <p className="error">{error}</p>}
            </section>
          </>
        )}
      </main>

      {menu && !leaving && (
        <Sheet title={menu.name} onClose={() => setMenu(null)}>
          <p className="muted small" style={{ marginBottom: 10 }}>{menu.n} membre{menu.n > 1 ? "s" : ""}</p>
          {people === null ? (
            <Loading inline />
          ) : (
            <ul className="players people">
              {people.map((m) => (
                <li key={m.id}>
                  <Avatar emoji={m.avatar_emoji} color={m.avatar_color} size={36} />
                  <span className="grow">
                    <b>{m.display_name}{m.id === me && " (moi)"}</b>
                    <small className="muted">{m.role === "admin" ? "Administrateur" : "Membre"}</small>
                  </span>
                  {m.role === "admin" && <span className="crown" title="Administrateur"><Icon name="crown" size={18} /></span>}
                  <BookBadge book={m.bookmaker ?? "winamax_fr"} size={22} />
                </li>
              ))}
            </ul>
          )}
          <div className="invite-box">
            <span className="muted small">Code</span>
            <b className="code">{menu.invite_code}</b>
          </div>
          <div className="row-btns">
            <button className="btn" onClick={() => shareInvite(menu, toast)}><Icon name="share" size={18} /> Partager</button>
            <button className="btn danger" onClick={() => setLeaving(menu)}><Icon name="back" size={18} /> Quitter</button>
          </div>
          <button className="btn primary block" style={{ marginTop: 10 }} onClick={() => { rememberGroup(menu.id); nav(`/g/${menu.id}`); }}>Ouvrir le groupe</button>
        </Sheet>
      )}
      {leaving && (
        <Sheet title={`Quitter « ${leaving.name} » ?`} onClose={() => setLeaving(null)} top>
          <p className="muted">
            Tu ne verras plus ses tickets ni son chat, et tes mises dans ce groupe sont retirées. Les tickets que tu as créés restent pour les autres.
            {leaving.n <= 1 ? " Tu es le dernier membre : le groupe sera supprimé." : " Tu pourras revenir avec le code d'invitation."}
          </p>
          <div className="row-btns">
            <button className="btn ghost" onClick={() => setLeaving(null)}>Annuler</button>
            <button className="btn danger" onClick={() => leave(leaving)} disabled={busy}>Quitter le groupe</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
