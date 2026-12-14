import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/format";
import { lastGroup } from "../lib/data";
import type { Group } from "../lib/types";
import { Avatar, Icon, Loading, Segmented, useToast } from "../components/ui";
import { shareInvite } from "./GroupHome";

export default function Groups() {
  const { session, profile } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [groups, setGroups] = useState<(Group & { n: number })[] | null>(null);
  const [mode, setMode] = useState<"create" | "join">("create");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(params.get("erreur") ? "Ce lien d'invitation ne marche pas." : null);

  useEffect(() => {
    supabase
      .from("group_members")
      .select("groups(*, group_members(count))")
      .eq("user_id", session!.user.id)
      .then(({ data }) => {
        setGroups(((data ?? []) as any[]).filter((r) => r.groups).map((r) => ({ ...r.groups, n: r.groups.group_members?.[0]?.count ?? 1 })));
      });
  }, [session]);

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

  const current = lastGroup();
  return (
    <div className="screen">
      <header className="bar">
        {current ? <Link to={`/g/${current}`} className="icon-btn" aria-label="Retour"><Icon name="back" /></Link> : <span className="icon-btn" />}
        <h1 className="bar-h1">Mes groupes</h1>
        <Link to="/reglages" className="icon-btn" aria-label="Réglages"><Avatar emoji={profile?.avatar_emoji} size={34} /></Link>
      </header>
      <main className="scroll pad">
        {groups === null ? (
          <Loading />
        ) : (
          <ul className="group-list">
            {groups.map((g) => (
              <li key={g.id} className={g.id === current ? "current" : ""}>
                <Link to={`/g/${g.id}`} className="group-link">
                  <b>{g.name}</b>
                  <span className="muted small">{g.n} membre{g.n > 1 ? "s" : ""}</span>
                </Link>
                <button className="icon-btn" onClick={() => shareInvite(g, toast)} aria-label={`Inviter dans ${g.name}`}><Icon name="share" /></button>
              </li>
            ))}
          </ul>
        )}
        {groups?.length === 0 && <p className="lead">Crée le groupe de ta bande et envoie-leur le lien. Ou entre le code reçu d'un pote.</p>}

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
      </main>
    </div>
  );
}
