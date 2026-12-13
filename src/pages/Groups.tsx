import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/format";
import type { Group } from "../lib/types";
import { Loading, TopBar } from "../components/ui";

export default function Groups() {
  const { session, profile } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [groups, setGroups] = useState<(Group & { n: number })[] | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(params.get("erreur") ? "Ce lien d'invitation ne marche pas." : null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("group_members")
        .select("groups(*, group_members(count))")
        .eq("user_id", session!.user.id);
      setGroups(((data ?? []) as any[]).filter((r) => r.groups).map((r) => ({ ...r.groups, n: r.groups.group_members?.[0]?.count ?? 1 })));
    })();
  }, [session]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const { data, error } = await supabase.rpc("create_group", { p_name: name });
    if (error) return setError(errorText(error));
    nav(`/g/${(data as Group).id}`);
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    const { data, error } = await supabase.rpc("join_group", { p_code: code });
    if (error) return setError(errorText(error));
    nav(`/g/${data}`);
  }

  return (
    <div className="app">
      <TopBar title="Mes groupes" sub={profile ? `Salut ${profile.display_name} 👋` : undefined} right={<Link to="/profil" className="iconbtn">{profile?.avatar_emoji ?? "⚽"}</Link>} />
      <main className="content no-nav">
        {error && <div className="error">{error}</div>}
        {groups === null ? (
          <Loading />
        ) : (
          groups.map((g) => (
            <Link key={g.id} to={`/g/${g.id}`} className="list-item">
              <div className="avatar">🎟️</div>
              <div className="grow">
                <b>{g.name}</b>
                <span className="small muted">{g.n} membre{g.n > 1 ? "s" : ""}</span>
              </div>
              <span className="muted">›</span>
            </Link>
          ))
        )}
        {groups?.length === 0 && (
          <p className="note">Crée le groupe de ta bande, puis envoie-leur le lien d'invitation. Ou entre le code reçu d'un pote.</p>
        )}

        <h2 className="section-title">Créer un groupe</h2>
        <form onSubmit={create} className="row">
          <input className="input grow" placeholder="Les rois du combiné" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
          <button className="btn primary">Créer</button>
        </form>

        <h2 className="section-title">Rejoindre avec un code</h2>
        <form onSubmit={join} className="row">
          <input className="input grow" placeholder="AB12CD34" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={12} required />
          <button className="btn">Rejoindre</button>
        </form>
      </main>
    </div>
  );
}
