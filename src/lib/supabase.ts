import { createClient } from "@supabase/supabase-js";

// Valeurs publiques (la clé « publishable » est faite pour être dans le navigateur ;
// la sécurité repose sur les règles RLS de la base).
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? "https://xbegpsnpmfpralvphopk.supabase.co";
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY ?? "sb_publishable_oDsnATdOzD4i4UsXGChlAw_qxcXvcTM";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
});

// Appel d'une fonction serveur (Edge Function) avec le jeton de l'utilisateur
export async function callFn<T = any>(
  name: string,
  opts: { method?: "GET" | "POST"; body?: unknown; query?: Record<string, string | number | undefined> } = {},
): Promise<T> {
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  const url = new URL(`${SUPABASE_URL}/functions/v1/${name}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      apikey: SUPABASE_KEY,
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error ?? `Erreur ${res.status}`) as Error & { status?: number; data?: any };
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

// Notification « fire and forget » (ne bloque jamais l'interface)
export function notify(type: string, id: string | number) {
  callFn("notify", { body: { type, id } }).catch(() => {});
}
