import { useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { callFn, supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { pendingInvite } from "../lib/data";
import { errorText } from "../lib/format";
import { Segmented } from "../components/ui";
import { Logo } from "../components/Logo";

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
    <div
      className="screen auth"
      onFocus={(e) => {
        // Le clavier mobile se lève : on recentre le champ une fois la fenêtre redimensionnée
        const el = e.target as HTMLElement;
        if (el.tagName === "INPUT") window.setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 320);
      }}
    >
      <main className="scroll auth-main">
        <div className="brand">
          <Logo size={64} />
          <h1>Betsy</h1>
          <p>Vos tickets de foot, à plusieurs. Chacun ajoute ses matchs, choisit sa mise et voit son gain.</p>
        </div>
        {invite && <p className="note">Tu as été invité dans un groupe : crée ton compte pour le rejoindre.</p>}
        {mode === "forgot" ? (
          sent ? (
            <div className="auth-card">
              <p>Si un compte existe pour <b>{email}</b>, un e-mail vient de partir. Ouvre le lien qu'il contient une seule fois, dans l'heure (pense aux spams).</p>
              <button className="btn ghost block" onClick={() => { setMode("login"); setSent(false); }}>Retour à la connexion</button>
            </div>
          ) : (
            <form onSubmit={sendReset} className="auth-card">
              <h2>Mot de passe oublié</h2>
              <p className="muted">Tu vas recevoir un lien pour en choisir un nouveau.</p>
              <label className="field">
                <span>E-mail</span>
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </label>
              {error && <p className="error">{error}</p>}
              <button className="btn primary block" disabled={busy}>{busy ? "Envoi…" : "Recevoir le lien"}</button>
              <button type="button" className="btn ghost block" onClick={() => { setMode("login"); setError(null); }}>Retour</button>
            </form>
          )
        ) : (
          <form onSubmit={submit} className="auth-card">
            <Segmented
              value={mode}
              onChange={(m) => { setMode(m); setError(null); }}
              options={[{ value: "login", label: "Connexion" }, { value: "signup", label: "Créer un compte" }]}
            />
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
            {error && <p className="error">{error}</p>}
            <button className="btn primary block big" disabled={busy}>
              {busy ? "Un instant…" : mode === "signup" ? "Créer mon compte" : "Me connecter"}
            </button>
            {mode === "login" && (
              <button type="button" className="btn link" onClick={() => { setMode("forgot"); setError(null); }}>
                Mot de passe oublié ?
              </button>
            )}
          </form>
        )}
        <p className="care">
          Réservé aux majeurs. Jouer comporte des risques : endettement, isolement, dépendance. Pour être aidé : 09 74 75 13 13 (Joueurs Info Service, appel non surtaxé).
        </p>
      </main>
    </div>
  );
}
