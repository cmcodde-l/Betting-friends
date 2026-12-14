import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { linkError, useAuth } from "../lib/auth";
import { errorText } from "../lib/format";
import { Loading, useToast } from "../components/ui";
import { Logo } from "../components/Logo";

// Page ouverte depuis le lien « mot de passe oublié » reçu par e-mail
export default function ResetPassword() {
  const { session, loading } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError("8 caractères minimum");
    if (password !== confirm) return setError("Les deux mots de passe ne sont pas identiques");
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(errorText(error));
    toast("Mot de passe changé");
    nav("/", { replace: true });
  }

  if (loading) return <Loading />;

  const expired = linkError && /expired|invalid|not found/i.test(linkError);
  return (
    <div className="screen auth">
      <main className="scroll auth-main">
        <div className="brand">
          <Logo size={64} />
          <h1>Nouveau mot de passe</h1>
        </div>
        {!session ? (
          <div className="auth-card">
            <p>
              {expired || !linkError
                ? "Ce lien a expiré ou a déjà servi. Un lien ne marche qu'une fois, dans l'heure qui suit l'e-mail."
                : `Ce lien ne fonctionne pas (${linkError}).`}
            </p>
            <Link to="/connexion" className="btn primary block">Redemander un e-mail</Link>
          </div>
        ) : (
          <form onSubmit={submit} className="auth-card">
            <p className="muted">Choisis ton nouveau mot de passe pour {session.user.email}.</p>
            <label className="field">
              <span>Nouveau mot de passe (8 caractères minimum)</span>
              <input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label className="field">
              <span>Confirme-le</span>
              <input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </label>
            {error && <p className="error">{error}</p>}
            <button className="btn primary block big" disabled={busy}>{busy ? "Un instant…" : "Enregistrer"}</button>
          </form>
        )}
      </main>
    </div>
  );
}
