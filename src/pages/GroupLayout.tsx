import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useNavigate, useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { rememberGroup } from "../lib/data";
import type { Group, Profile } from "../lib/types";
import { Loading } from "../components/ui";
import { useAuth } from "../lib/auth";

type Member = Pick<Profile, "id" | "display_name" | "avatar_emoji"> & { role: string };
type GroupCtx = {
  group: Group;
  members: Member[];
  names: Map<string, { name: string; emoji: string }>;
  reloadMembers: () => void;
};

const Ctx = createContext<GroupCtx | null>(null);
export const useGroup = () => useContext(Ctx)!;

export default function GroupLayout() {
  const { gid } = useParams();
  const nav = useNavigate();
  const { profile } = useAuth();
  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const { data: g } = await supabase.from("groups").select("*").eq("id", gid!).maybeSingle();
    if (!g) return setMissing(true);
    setGroup(g as Group);
    rememberGroup(g.id);
    const { data: m } = await supabase
      .from("group_members")
      .select("role, profiles(id, display_name, avatar_emoji)")
      .eq("group_id", gid!);
    setMembers(((m ?? []) as any[]).filter((r) => r.profiles).map((r) => ({ ...r.profiles, role: r.role })));
  }, [gid]);

  useEffect(() => {
    setGroup(null);
    setMissing(false);
    load();
  }, [load]);

  useEffect(() => {
    if (missing) nav("/groupes", { replace: true });
  }, [missing, nav]);

  const names = useMemo(() => {
    const m = new Map<string, { name: string; emoji: string }>();
    for (const p of members) m.set(p.id, { name: p.display_name, emoji: p.avatar_emoji });
    if (profile) m.set(profile.id, { name: profile.display_name, emoji: profile.avatar_emoji });
    return m;
  }, [members, profile]);

  if (!group) return <Loading />;

  return (
    <Ctx.Provider value={{ group, members, names, reloadMembers: load }}>
      <div className="app">
        <Outlet />
      </div>
      <div className="bottomnav">
        <nav>
          <NavLink to={`/g/${group.id}`} end>
            <span className="ico">🎟️</span>Fil
          </NavLink>
          <NavLink to={`/g/${group.id}/collectif`}>
            <span className="ico">🤝</span>Collectif
          </NavLink>
          <NavLink to={`/g/${group.id}/nouveau`} className="plus" aria-label="Poster un ticket">
            <span className="ico">+</span>
          </NavLink>
          <NavLink to={`/g/${group.id}/stats`}>
            <span className="ico">🏆</span>Stats
          </NavLink>
          <NavLink to={`/g/${group.id}/analyses`}>
            <span className="ico">🔎</span>Analyses
          </NavLink>
        </nav>
      </div>
    </Ctx.Provider>
  );
}

export function GroupHeaderRight() {
  const { profile } = useAuth();
  return (
    <Link to="/profil" className="iconbtn" aria-label="Mon profil">
      {profile?.avatar_emoji ?? "⚽"}
    </Link>
  );
}
