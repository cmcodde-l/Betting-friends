import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Outlet, useNavigate, useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { rememberGroup } from "../lib/data";
import type { Book, Group, Member } from "../lib/types";
import { Loading } from "../components/ui";
import { useAuth } from "../lib/auth";

type GroupCtx = {
  group: Group;
  members: Member[];
  reload: () => Promise<void>;
  who: (id: string | null | undefined) => { name: string; emoji: string; color: string | null; book: Book };
};

const Ctx = createContext<GroupCtx | null>(null);
export const useGroup = () => useContext(Ctx)!;

export default function GroupLayout() {
  const { gid } = useParams();
  const nav = useNavigate();
  const { profile } = useAuth();
  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<Member[]>([]);

  const load = useCallback(async () => {
    const { data: g } = await supabase.from("groups").select("*").eq("id", gid!).maybeSingle();
    if (!g) {
      rememberGroup("");
      return nav("/groupes", { replace: true });
    }
    setGroup(g as Group);
    rememberGroup(g.id);
    const { data: m } = await supabase.from("group_members").select("role, profiles(id, display_name, avatar_emoji, avatar_color, bookmaker)").eq("group_id", gid!);
    setMembers(((m ?? []) as any[]).filter((r) => r.profiles).map((r) => ({ ...r.profiles, role: r.role })));
  }, [gid, nav]);

  useEffect(() => {
    setGroup(null);
    load();
  }, [load]);

  const who = useMemo(() => {
    const map = new Map<string, { name: string; emoji: string; color: string | null; book: Book }>();
    for (const p of members) map.set(p.id, { name: p.display_name, emoji: p.avatar_emoji, color: p.avatar_color ?? null, book: p.bookmaker ?? "winamax_fr" });
    if (profile) map.set(profile.id, { name: profile.display_name, emoji: profile.avatar_emoji, color: profile.avatar_color ?? null, book: profile.bookmaker });
    return (id: string | null | undefined) => (id && map.get(id)) || { name: "Un ancien membre", emoji: "👻", color: null, book: "winamax_fr" as Book };
  }, [members, profile]);

  if (!group) return <Loading />;
  return (
    <Ctx.Provider value={{ group, members, who, reload: load }}>
      <Outlet />
    </Ctx.Provider>
  );
}
