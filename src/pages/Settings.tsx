import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { currentSubscription, disablePush, enablePush, pushSupport } from "../lib/push";
import { AVATAR_COLORS, BOOKS, EMOJI_GROUPS, errorText } from "../lib/format";
import type { Profile } from "../lib/types";
import { Avatar, BookBadge, Icon, Sheet, Switch, useToast } from "../components/ui";
import { InstallHelp, useInstallAction } from "../components/Install";
import { Logo } from "../components/Logo";

// Notifications qu'on peut recevoir. `soon` : pas encore envoyées, affichées pour info.
const NOTIFS: { key: string; title: string; hint: string; soon?: boolean }[] = [
  { key: "new_ticket", title: "Nouveau ticket d'un pote", hint: "Quand quelqu'un lance un ticket dans un de tes groupes." },
  { key: "chat", title: "Messages d'un ticket", hint: "Chaque message écrit dans le chat d'un ticket." },
  { key: "group_chat", title: "Messages du groupe", hint: "Chaque message du chat général d'un groupe." },
  { key: "result", title: "Résultat de mes tickets", hint: "Gagné ou perdu, dès que le dernier match est joué.", soon: true },
  { key: "lock", title: "Ticket bientôt verrouillé", hint: "Un rappel avant le coup d'envoi du premier match.", soon: true },
  { key: "friend", title: "Un pote gagne ou perd", hint: "Le résultat des tickets de tes potes.", soon: true },
];

export default function Settings() {
  const { session, profile, refreshProfile } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(profile?.display_name ?? "");
  const [stake, setStake] = useState(String(profile?.default_stake ?? 10).replace(".", ","));
  const [pushOn, setPushOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"emoji" | "password" | null>(null);
  const support = pushSupport();
  const install = useInstallAction();

  useEffect(() => {
    setName(profile?.display_name ?? "");
    setStake(String(profile?.default_stake ?? 10).replace(".", ","));
  }, [profile]);
  useEffect(() => {
    currentSubscription().then((s) => setPushOn(!!s));
  }, []);

  async function save(patch: Partial<Profile>, msg = "Enregistré") {
    const { error } = await supabase.from("profiles").update(patch).eq("id", session!.user.id);
    if (error) return toast(errorText(error));
    await refreshProfile();
    toast(msg);
  }

  async function togglePush() {
    setBusy(true);
    try {
      if (pushOn) {
        await disablePush();
        setPushOn(false);
      } else {
        await enablePush(session!.user.id);
        setPushOn(true);
        toast("Notifications activées");
      }
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!profile) return null;

  return (
    <div className="screen">
      <header className="bar">
        <button className="icon-btn" onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav("/"))} aria-label="Retour"><Icon name="back" /></button>
        <h1 className="bar-h1">Réglages</h1>
      </header>
      <main className="scroll pad settings">
        <section className="set-card me">
          <button className="avatar-edit" onClick={() => setSheet("emoji")} aria-label="Changer mon picto">
            <Avatar emoji={profile.avatar_emoji} color={profile.avatar_color} size={64} />
            <span className="edit-badge"><Icon name="pen" size={12} /></span>
          </button>
          <form className="grow" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name !== profile.display_name) save({ display_name: name.trim() }, "Pseudo changé"); }}>
            <label className="lbl" htmlFor="pseudo">Pseudo (unique)</label>
            <div className="inline-field">
              <input id="pseudo" className="input" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
              {name.trim() && name !== profile.display_name && <button className="btn small primary">OK</button>}
            </div>
          </form>
        </section>

        <section className="set-card">
          <h2>Mon bookmaker</h2>
          <p className="muted small">Les cotes et ton gain sont calculés avec ce bookmaker.</p>
          <div className="book-choice row3">
            {BOOKS.map((b) => (
              <button key={b.key} className={profile.bookmaker === b.key ? "on" : ""} onClick={() => save({ bookmaker: b.key }, `Cotes ${b.name} affichées`)} aria-pressed={profile.bookmaker === b.key}>
                <BookBadge book={b.key} size={30} />
                <span>{b.name}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="set-card">
          <h2>Mise par défaut</h2>
          <form className="inline-field" onSubmit={(e) => {
            e.preventDefault();
            const n = Number(stake.replace(",", "."));
            if (Number.isFinite(n) && n >= 0) save({ default_stake: n });
          }}>
            <input className="input" inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} aria-label="Mise par défaut en euros" />
            <span className="unit">€</span>
            <button className="btn small">Enregistrer</button>
          </form>
          <p className="muted small">Proposée sur chaque nouveau ticket. Tu peux la changer ticket par ticket.</p>
        </section>

        <section className="set-card">
          <h2>Notifications</h2>
          <div className="toggle-line">
            <span>
              Sur cet appareil
              <small className="muted">{support.ok ? (pushOn ? "Activées" : "Désactivées") : support.reason}</small>
            </span>
            {support.ok && (busy ? <div className="spinner" /> : <Switch on={pushOn} onChange={togglePush} label="Notifications sur cet appareil" />)}
          </div>
          <ul className="notif-list">
            {NOTIFS.map((n) => {
              const on = !(profile.notif_off ?? []).includes(n.key);
              return (
                <li key={n.key} className={n.soon ? "soon" : ""}>
                  <span className="grow">
                    <b>{n.title}{n.soon && <em className="soon-tag">Bientôt</em>}</b>
                    <small className="muted">{n.hint}</small>
                  </span>
                  {n.soon ? <Switch on={false} onChange={() => {}} label={`${n.title} (bientôt)`} /> : (
                    <Switch on={on} label={n.title} onChange={(v) => {
                      const off = new Set(profile.notif_off ?? []);
                      if (v) off.delete(n.key); else off.add(n.key);
                      save({ notif_off: [...off] });
                    }} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {!install.installed && (
          <section className="set-card install-card">
            <Logo size={44} />
            <span className="grow">
              <b>Installer Betsy</b>
              <small className="muted">Sur l'écran d'accueil de ton iPhone ou Android, comme une vraie app.</small>
            </span>
            <button className="btn small primary" onClick={install.run}>Installer</button>
          </section>
        )}

        <section className="set-card links">
          <Link to="/groupes"><Icon name="users" /> Mes groupes <span className="muted">Créer, rejoindre, inviter</span></Link>
          <button onClick={() => setSheet("password")}><Icon name="pen" /> Changer mon mot de passe</button>
          <button onClick={async () => { await supabase.auth.signOut(); nav("/connexion", { replace: true }); }}><Icon name="back" /> Me déconnecter</button>
        </section>
        <p className="muted small center">Connecté avec {session?.user.email}</p>

        <p className="care">
          Jouer doit rester un plaisir : fixe-toi un budget et ne cherche pas à te refaire. Besoin d'en parler : 09 74 75 13 13 (Joueurs Info Service, appel non surtaxé).
        </p>
      </main>

      {sheet === "emoji" && (
        <Sheet title="Mon picto" onClose={() => setSheet(null)} tall>
          <div className="sheet-scroll">
            <div className="avatar-preview">
              <Avatar emoji={profile.avatar_emoji} color={profile.avatar_color} size={72} />
              <span className="muted small">C'est ce picto que tes potes voient dans le chat et la liste des participants.</span>
            </div>
            <h3 className="picker-h">Couleur</h3>
            <div className="color-row" role="radiogroup" aria-label="Couleur du picto">
              <button
                role="radio"
                aria-checked={!profile.avatar_color}
                aria-label="Blanc"
                className={`swatch ${!profile.avatar_color ? "on" : ""}`}
                style={{ background: "#ffffff" }}
                onClick={() => save({ avatar_color: null })}
              />
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  role="radio"
                  aria-checked={profile.avatar_color === c}
                  aria-label={`Couleur ${c}`}
                  className={`swatch ${profile.avatar_color === c ? "on" : ""}`}
                  style={{ background: c }}
                  onClick={() => save({ avatar_color: c })}
                />
              ))}
            </div>
            {EMOJI_GROUPS.map((g) => (
              <section key={g.name}>
                <h3 className="picker-h">{g.name}</h3>
                <div className="emoji-grid">
                  {g.items.map((e) => (
                    <button key={e} className={profile.avatar_emoji === e ? "on" : ""} onClick={() => save({ avatar_emoji: e })} aria-label={e}>{e}</button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </Sheet>
      )}
      {sheet === "password" && <PasswordSheet onClose={() => setSheet(null)} />}
      {install.help && <InstallHelp onClose={install.closeHelp} />}
    </div>
  );
}

export function PasswordSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError("8 caractères minimum");
    if (password !== confirm) return setError("Les deux mots de passe sont différents");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(errorText(error));
    toast("Mot de passe changé");
    onClose();
  }
  return (
    <Sheet title="Nouveau mot de passe" onClose={onClose}>
      <form onSubmit={save} className="stack">
        <label className="field">
          <span>Nouveau mot de passe (8 caractères minimum)</span>
          <input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="field">
          <span>Confirme-le</span>
          <input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary block" disabled={busy}>Enregistrer</button>
      </form>
    </Sheet>
  );
}
