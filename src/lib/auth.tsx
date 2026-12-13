import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Profile } from "./types";

type AuthCtx = {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  recovery: boolean; // arrivé via un lien « mot de passe oublié »
  refreshProfile: () => Promise<void>;
};

// Lu avant que Supabase ne nettoie l'adresse
const initialHash = typeof location !== "undefined" ? location.hash : "";
const rawLinkError = /error_description=([^&]+)/.exec(initialHash)?.[1];
export const linkError = rawLinkError ? decodeURIComponent(rawLinkError.replace(/\+/g, " ")) : null;

const Ctx = createContext<AuthCtx>({ session: null, profile: null, loading: true, recovery: false, refreshProfile: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(initialHash.includes("type=recovery"));

  const loadProfile = useCallback(async (uid: string | undefined) => {
    if (!uid) return setProfile(null);
    const { data } = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
    setProfile(data as Profile | null);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadProfile(data.session?.user.id);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      if (event === "USER_UPDATED" || event === "SIGNED_OUT") setRecovery(false);
      setSession(s);
      setTimeout(() => loadProfile(s?.user.id), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  const refreshProfile = useCallback(() => loadProfile(session?.user.id), [loadProfile, session]);

  return <Ctx.Provider value={{ session, profile, loading, recovery, refreshProfile }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
export const useUserId = () => useContext(Ctx).session?.user.id ?? "";
