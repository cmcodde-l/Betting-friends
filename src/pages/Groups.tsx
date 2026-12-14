import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { errorText, fmtEuros, parseScore, pickOutlook, ticketSummary, timeAgo, whenShort } from "../lib/format";
import { loadAllTickets, rememberGroup } from "../lib/data";
import { AVATAR_COLORS } from "../lib/format";
import type { Group, SharedTicket } from "../lib/types";
import { Avatar, Icon, Loading, Segmented, Sheet, useToast } from "../components/ui";
import { SwipeRow } from "../components/SwipeRow";
import { isLive } from "../components/LiveBoard";
import { shareInvite } from "./GroupHome";

type GroupRow = Group & { n: number; role: string };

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
  const [openRow, setOpenRow] = useState<string | null>(null);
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
    const m = new Map<string, { open: number; live: number; last: string | null }>();
    for (const t of tickets ?? []) {
      const s = ticketSummary(t.shared_picks, book, now);
      const e = m.get(t.group_id) ?? { open: 0, live: 0, last: null };
      if (s.status === "open" || s.status === "empty") e.open++;
      if (s.status === "locked" && t.shared_picks.some(isLive)) e.live++;
      if (!e.last || t.updated_at > e.last) e.last = t.updated_at;
      m.set(t.group_id, e);
    }
    return m;
  }, [tickets, book, now]);
  const gname = (id: string) => groups?.find((g) => g.id === id)?.name ?? "";

  const liveTickets = (tickets ?? []).filter((t) => ticketSummary(t.shared_picks, book, now).status === "locked" && t.shared_picks.some(isLive));
  const soon = (tickets ?? [])
    .map((t) => ({ t, s: ticketSummary(t.shared_picks, book, now) }))
    .filter((x) => x.s.status === "open" && x.s.lockAt && x.s.lockAt - now < 3 * 86400000)
    .sort((a, b) => a.s.lockAt! - b.s.lockAt!)
    .slice(0, 3);

  // Bilan : mes tickets joués dont le résultat est connu
  const bilan = useMemo(() => {
    let played = 0, won = 0, net = 0;
    for (const t of tickets ?? []) {
      const mine = t.shared_stakes.find((s) => s.user_id === me);
      if (!mine?.played) continue;
      const s = ticketSummary(t.shared_picks, book, now);
      if (s.status !== "won" && s.status !== "lost") continue;
      played++;
      if (s.status === "won" && s.total) {
        won++;
        net += Number(mine.stake) * s.total - Number(mine.stake);
      } else net -= Number(mine.stake);
    }
    return { played, won, net };
  }, [tickets, book, me, now]);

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
    if (error) return toast(errorText(error));
    rememberGroup("");
    toast(`Tu as quitté « ${g.name} »`);
    setOpenRow(null);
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
        <Link to="/reglages" className="icon-btn" aria-label="Réglages"><Icon name="gear" size={22} /></Link>
      </header>

      <main className="scroll pad">
        {groups === null ? (
          <Loading />
        ) : (
          <>
            {liveTickets.length > 0 && (
              <section className="home-sec">
                <h2 className="sec-h live"><span className="live-dot" /> En direct</h2>
                <ul className="home-cards">
                  {liveTickets.map((t) => {
                    const lives = t.shared_picks.filter(isLive);
                    const p = lives[0];
                    const sc = parseScore(p.score);
                    const out = pickOutlook(p);
                    return (
                      <li key={t.id}>
                        <Link to={`/g/${t.group_id}/t/${t.id}`} className={`hc live ${out ?? ""}`}>
                          <span className="hc-top"><b>{t.title}</b><small>{gname(t.group_id)}</small></span>
                          <span className="hc-score">
                            <span>{p.home}</span>
                            <b>{sc ? `${sc[0]} – ${sc[1]}` : "– –"}</b>
                            <span className="right">{p.away}</span>
                          </span>
                          <span className="hc-foot">
                            <span>{p.minute ? `${p.minute}'` : "En cours"}{lives.length > 1 ? ` · +${lives.length - 1} autre${lives.length > 2 ? "s" : ""} en direct` : ""}</span>
                            {out && <span className={`lc-out ${out}`}>{out === "ok" ? "Dans les clous" : "À la peine"}</span>}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {soon.length > 0 && (
              <section className="home-sec">
                <h2 className="sec-h">À jouer bientôt</h2>
                <ul className="home-cards">
                  {soon.map(({ t, s }) => {
                    const mine = t.shared_stakes.find((x) => x.user_id === me);
                    return (
                      <li key={t.id}>
                        <Link to={`/g/${t.group_id}/t/${t.id}`} className="hc">
                          <span className="hc-top"><b>{t.title}</b><small>{gname(t.group_id)}</small></span>
                          <span className="hc-foot">
                            <span><Icon name="lock" size={13} /> Se verrouille {whenShort(new Date(s.lockAt!).toISOString()).toLowerCase()}</span>
                            <span className={`hc-played ${mine?.played ? "yes" : ""}`}>{mine?.played ? "Joué" : "Pas encore joué"}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {bilan.played > 0 && (
              <section className="home-sec">
                <h2 className="sec-h">Mon bilan</h2>
                <div className="bilan">
                  <span><small>Joués</small><b>{bilan.played}</b></span>
                  <span><small>Gagnés</small><b>{bilan.won}</b></span>
                  <span className={bilan.net >= 0 ? "pos" : "neg"}><small>Résultat</small><b>{bilan.net >= 0 ? "+" : "−"}{fmtEuros(Math.abs(bilan.net), 2)}</b></span>
                </div>
                <p className="muted small">Calculé sur les tickets que tu as joués et qui sont terminés, avec les cotes de ton bookmaker.</p>
              </section>
            )}

            <section className="home-sec">
              <h2 className="sec-h">Mes groupes</h2>
              {groups.length === 0 ? (
                <p className="lead">Crée le groupe de ta bande et envoie-leur le lien. Ou entre le code reçu d'un pote.</p>
              ) : (
                <>
                  <ul className="group-list">
                    {groups.map((g) => {
                      const info = byGroup.get(g.id);
                      return (
                        <li key={g.id}>
                          <SwipeRow
                            side="left"
                            actions={[{ label: "Quitter", icon: "back", tone: "danger", onClick: () => setLeaving(g) }]}
                            open={openRow === g.id}
                            onOpenChange={(o) => setOpenRow(o ? g.id : null)}
                          >
                            <Link to={`/g/${g.id}`} draggable={false} className="group-row" onClick={() => rememberGroup(g.id)}>
                              <span className="g-ico" style={{ background: tint(g.name) }} aria-hidden="true">{initials(g.name)}</span>
                              <span className="grow">
                                <b>{g.name}</b>
                                <small className="muted">
                                  {g.n} membre{g.n > 1 ? "s" : ""}
                                  {info?.last ? ` · actif ${timeAgo(info.last)}` : ""}
                                </small>
                              </span>
                              {info?.live ? <span className="pill s-live"><span className="live-dot" />{info.live} en direct</span>
                                : info?.open ? <span className="pill s-open">{info.open} à venir</span> : null}
                              <Icon name="chev" size={18} />
                            </Link>
                          </SwipeRow>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="hint left">Glisse un groupe vers la droite pour le quitter.</p>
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

      {leaving && (
        <Sheet title={`Quitter « ${leaving.name} » ?`} onClose={() => setLeaving(null)}>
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
