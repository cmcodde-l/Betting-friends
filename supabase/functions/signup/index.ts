// Création de compte sans e-mail de confirmation (pseudo + e-mail + mot de passe).
import { admin, errorMessage, json, preflight } from "../_shared/http.ts";

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);

  try {
    const { email, password, display_name } = await req.json();
    const mail = String(email ?? "").trim().toLowerCase();
    const name = String(display_name ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return json({ error: "Adresse e-mail invalide" }, 400);
    if (String(password ?? "").length < 8) return json({ error: "Mot de passe : 8 caractères minimum" }, 400);
    if (name.length < 1 || name.length > 30) return json({ error: "Pseudo : entre 1 et 30 caractères" }, 400);

    const { data: free, error: e0 } = await admin.rpc("pseudo_available", { p_pseudo: name });
    if (e0) return json({ error: e0.message }, 500);
    if (!free) return json({ error: "Ce pseudo est déjà pris : choisis-en un autre" }, 409);

    const { error } = await admin.auth.admin.createUser({
      email: mail,
      password: String(password),
      email_confirm: true,
      user_metadata: { display_name: name },
    });
    if (error) {
      if (/already|registered|exists/i.test(error.message)) {
        return json({ error: "Un compte existe déjà avec cet e-mail" }, 409);
      }
      if (/database error|profiles_pseudo_unique|duplicate/i.test(error.message)) {
        return json({ error: "Ce pseudo est déjà pris : choisis-en un autre" }, 409);
      }
      return json({ error: error.message }, 400);
    }
    return json({ ok: true });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
