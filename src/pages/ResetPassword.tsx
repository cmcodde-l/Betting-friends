import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { linkError, useAuth } from "../lib/auth";
import { errorText } from "../lib/format";
import { Loading, useToast } from "../components/ui";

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
    toast("Mot de passe changé ✓");
    nav("/", { replace: true });
  }

  if (loading) return <Loading />;

  return (
    <div className="app">
      <div className="hero-login">
        <div className="logo">Nouveau<br /><em>mot de passe</em></div>
        {!session ? (
          <>
            <p>{linkError ? `Ce lien ne fonctionne plus (${linkError}).` : "Ce lien a expiré ou a déjà servi."}</p>
            <p>Redemande un e-mail depuis l'écran de connexion.</p>
            <Link to="/connexion" className="btn primary block">Retour à la connexion</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <p>Choisis ton nouveau mot de passe ({session.user.email}).</p>
            <label className="field">
              <span>Nouveau mot de passe (8 caractères minimum)</span>
              <input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label className="field">
              <span>Confirme-le</span>
              <input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </label>
            {error && <div className="error">{error}</div>}
            <button className="btn primary block" disabled={busy}>{busy ? "…" : "Enregistrer"}</button>
          </form>
        )}
      </div>
    </div>
  );
}
