import { useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { callFn, supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { pendingInvite } from "../lib/data";
import { errorText } from "../lib/format";

export default function Login() {
  const { session } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const invite = pendingInvite();
  const [mode, setMode] = useState<"login" | "signup" | "forgot">(invite ? "signup" : "login");
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const after = () => (invite ? `/rejoindre/${invite}` : params.get("next") || "/");
  if (session) return <Navigate to={after()} replace />;

  async function sendReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${location.origin}${import.meta.env.BASE_URL}reinitialiser`,
    });
    setBusy(false);
    if (!error) return setSent(true);
    if (/not authorized/i.test(error.message)) setError("L'envoi d'e-mails n'est pas encore activé pour cette adresse. Demande à l'admin du groupe.");
    else if (/rate limit|too many/i.test(error.message)) setError("Trop de demandes d'e-mail : réessaie dans une heure.");
    else setError(errorText(error));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "signup") {
        await callFn("signup", { body: { email, password, display_name: name } });
      }
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) throw error;
      nav(after(), { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <div className="hero-login">
        <div className="logo">
          App<em>-</em>pari
        </div>
        <p>Tes paris, tes potes, en direct. Poste ton ticket, suis le match ensemble et vois qui a le meilleur flair.</p>
        {invite && <div className="note" style={{ marginBottom: 16 }}>🎟️ Tu as été invité dans un groupe : crée ton compte pour le rejoindre.</div>}
        {mode === "forgot" ? (
          sent ? (
            <div className="stack">
              <div className="note">📬 Si un compte existe pour <b>{email}</b>, un e-mail vient de partir. Ouvre le lien qu'il contient pour choisir un nouveau mot de passe (pense aux spams).</div>
              <button className="btn ghost block" onClick={() => { setMode("login"); setSent(false); }}>Retour à la connexion</button>
            </div>
          ) : (
            <form onSubmit={sendReset}>
              <p>Entre ton e-mail : tu vas recevoir un lien pour choisir un nouveau mot de passe.</p>
              <label className="field">
                <span>E-mail</span>
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </label>
              {error && <div className="error">{error}</div>}
              <button className="btn primary block" disabled={busy}>{busy ? "…" : "Recevoir le lien"}</button>
              <button type="button" className="btn ghost block" style={{ marginTop: 10 }} onClick={() => { setMode("login"); setError(null); }}>Retour</button>
            </form>
          )
        ) : (
        <>
        <div className="tabs">
          <button className={mode === "login" ? "on" : ""} onClick={() => setMode("login")}>Connexion</button>
          <button className={mode === "signup" ? "on" : ""} onClick={() => setMode("signup")}>Créer un compte</button>
        </div>
        <form onSubmit={submit}>
          {mode === "signup" && (
            <label className="field">
              <span>Pseudo (vu par tes potes)</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required autoComplete="nickname" />
            </label>
          )}
          <label className="field">
            <span>E-mail</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          <label className="field">
            <span>Mot de passe {mode === "signup" && "(8 caractères minimum)"}</span>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === "signup" ? 8 : undefined}
              required
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
            />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn primary block" disabled={busy} style={{ marginTop: 8 }}>
            {busy ? "…" : mode === "signup" ? "Créer mon compte" : "Me connecter"}
          </button>
          {mode === "login" && (
            <button type="button" className="btn ghost block" style={{ marginTop: 10 }} onClick={() => { setMode("forgot"); setError(null); }}>
              Mot de passe oublié ?
            </button>
          )}
        </form>
        </>
        )}
        <p className="footer-note">
          Réservé aux majeurs. Jouer comporte des risques : endettement, isolement, dépendance.
          <br />
          Pour être aidé : 09 74 75 13 13 (Joueurs Info Service, appel non surtaxé).
        </p>
      </div>
    </div>
  );
}
