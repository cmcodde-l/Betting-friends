import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { lastGroup } from "../lib/data";
import { currentSubscription, disablePush, enablePush, pushSupport } from "../lib/push";
import { EMOJIS, errorText } from "../lib/format";
import type { Profile } from "../lib/types";
import { Sheet, Switch, TopBar, useToast } from "../components/ui";

const LEVELS: { v: Profile["notif_level"]; t: string; d: string }[] = [
  { v: "tout", t: "Tout le direct", d: "Coups d'envoi, buts, cartons rouges, chat, tickets des potes…" },
  { v: "essentiel", t: "L'essentiel", d: "Sélections validées/perdues, « plus qu'une sélection », nouveaux tickets, sondages, collectifs." },
  { v: "resultat", t: "Résultats seulement", d: "Uniquement quand ton ticket est gagné ou perdu." },
  { v: "aucune", t: "Aucune", d: "Pas de notification." },
];

export default function ProfilePage() {
  const { session, profile, refreshProfile } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(profile?.display_name ?? "");
  const [pushOn, setPushOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const support = pushSupport();
  const back = lastGroup() ? `/g/${lastGroup()}` : "/groupes";

  useEffect(() => {
    setName(profile?.display_name ?? "");
  }, [profile]);
  useEffect(() => {
    currentSubscription().then((s) => setPushOn(!!s));
  }, []);

  async function save(patch: Partial<Profile>) {
    const { error } = await supabase.from("profiles").update(patch).eq("id", session!.user.id);
    if (error) return toast(errorText(error));
    await refreshProfile();
    toast("Enregistré ✓");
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
        toast("Notifications activées 🔔");
      }
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await supabase.auth.signOut();
    nav("/connexion", { replace: true });
  }

  if (!profile) return null;

  return (
    <div className="app">
      <TopBar title="Mon profil" back={back} />
      <main className="content no-nav">
        <label className="field">
          <span>Pseudo</span>
          <div className="row">
            <input className="input grow" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
            <button className="btn" disabled={!name.trim() || name === profile.display_name} onClick={() => save({ display_name: name.trim() })}>OK</button>
          </div>
        </label>
        <div className="field">
          <span>Mon emoji</span>
          <div className="chips" style={{ flexWrap: "wrap" }}>
            {EMOJIS.map((e) => (
              <button key={e} className={`chip ${profile.avatar_emoji === e ? "on" : ""}`} style={{ fontSize: 20 }} onClick={() => save({ avatar_emoji: e })}>{e}</button>
            ))}
          </div>
        </div>

        <h2 className="section-title">Notifications</h2>
        <div className="card">
          <div className="toggle" style={{ borderTop: 0, paddingTop: 0 }}>
            <span>
              Sur cet appareil
              <br />
              <span className="small muted">{support.ok ? (pushOn ? "Activées" : "Désactivées") : support.reason}</span>
            </span>
            {support.ok && (busy ? <div className="spinner" /> : <Switch on={pushOn} onChange={togglePush} label="Notifications" />)}
          </div>
        </div>
        <div style={{ marginTop: 10 }}>
          {LEVELS.map((l) => (
            <button key={l.v} className={`radio-card ${profile.notif_level === l.v ? "on" : ""}`} onClick={() => save({ notif_level: l.v })}>
              <span className="r" />
              <span>
                <b>{l.t}</b>
                <br />
                <span className="small muted">{l.d}</span>
              </span>
            </button>
          ))}
        </div>

        <h2 className="section-title">Confidentialité</h2>
        <div className="card">
          <div className="toggle" style={{ borderTop: 0, paddingTop: 0 }}>
            <span>
              Montrer mes mises par défaut
              <br />
              <span className="small muted">Sinon tes potes voient tes cotes et ton ROI, pas les montants.</span>
            </span>
            <Switch on={profile.show_stakes} onChange={(v) => save({ show_stakes: v })} label="Montrer mes mises" />
          </div>
        </div>

        <h2 className="section-title">Compte</h2>
        <Link to="/groupes" className="list-item">
          <div className="avatar">👥</div>
          <div className="grow"><b>Mes groupes</b><span className="small muted">Créer, rejoindre, changer de groupe</span></div>
          <span className="muted">›</span>
        </Link>
        <button className="btn ghost block" style={{ marginBottom: 10 }} onClick={() => setPwdOpen(true)}>Changer mon mot de passe</button>
        <button className="btn ghost block" onClick={logout}>Se déconnecter</button>
        <p className="small muted" style={{ marginTop: 10 }}>Connecté avec {session?.user.email}</p>

        <div className="note" style={{ marginTop: 22 }}>
          <b>Jouer doit rester un plaisir.</b> Fixe-toi un budget, ne cherche pas à te refaire. Besoin d'en parler : <b>09 74 75 13 13</b> (Joueurs Info Service, 7j/7, appel non surtaxé). Tu peux aussi demander l'interdiction de jeux auprès de l'ANJ.
        </div>
      </main>
      {pwdOpen && <PasswordSheet onClose={() => setPwdOpen(false)} />}
    </div>
  );
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError("8 caractères minimum");
    if (password !== confirm) return setError("Les deux mots de passe ne sont pas identiques");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(errorText(error));
    toast("Mot de passe changé ✓");
    onClose();
  }
  return (
    <Sheet title="Nouveau mot de passe" onClose={onClose}>
      <form onSubmit={save}>
        <label className="field">
          <span>Nouveau mot de passe (8 caractères minimum)</span>
          <input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="field">
          <span>Confirme-le</span>
          <input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary block" disabled={busy}>Enregistrer</button>
      </form>
    </Sheet>
  );
}
