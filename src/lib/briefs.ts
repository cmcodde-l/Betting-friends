import { useEffect, useRef, useState } from "react";
import { callFn, supabase } from "./supabase";
import { started } from "./format";
import type { Brief, TicketPick } from "./types";

export type BriefEntry = { state: "loading" } | { state: "ok"; brief: Brief } | { state: "none" };

// Analyse automatique des matchs du ticket : on lit les fiches déjà rédigées, puis on demande
// les manquantes (deux à la fois). Un match déjà commencé n'est plus analysé.
export function useBriefs(picks: TicketPick[]): Map<string, BriefEntry> {
  const [entries, setEntries] = useState<Record<string, BriefEntry>>({});
  const tried = useRef(new Set<string>());
  const off = useRef(false);
  const key = [...new Set(picks.map((p) => p.event_id))].sort().join(",");

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const set = (id: string, e: BriefEntry) => alive && setEntries((cur) => ({ ...cur, [id]: e }));
    (async () => {
      const ids = key.split(",");
      const { data } = await supabase.from("match_briefs").select("event_id, data").in("event_id", ids);
      if (!alive) return;
      const have = new Map<string, Brief>((data ?? []).map((r: any) => [r.event_id, r.data as Brief]));
      setEntries((cur) => {
        const next = { ...cur };
        for (const [id, brief] of have) next[id] = { state: "ok", brief };
        return next;
      });
      if (off.current) return;
      const queue = new Map<string, TicketPick>();
      for (const p of picks) {
        if (!have.has(p.event_id) && !started(p.kickoff) && !tried.current.has(p.event_id)) queue.set(p.event_id, p);
      }
      for (const id of queue.keys()) {
        tried.current.add(id);
        set(id, { state: "loading" });
      }
      const work = [...queue.values()];
      const worker = async () => {
        for (let p = work.shift(); p && alive && !off.current; p = work.shift()) {
          try {
            const r = await callFn<{ brief: Brief | null; reason?: string }>("match-brief", {
              body: { event_id: p.event_id, home: p.home, away: p.away, league: p.league, country: p.country, kickoff: p.kickoff },
            });
            if (r.reason === "no_key") off.current = true;
            set(p.event_id, r.brief ? { state: "ok", brief: r.brief } : { state: "none" });
          } catch {
            set(p.event_id, { state: "none" });
          }
        }
      };
      await Promise.all([worker(), worker()]);
      if (off.current && alive) setEntries((cur) => Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, v.state === "loading" ? { state: "none" } : v])));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return new Map(Object.entries(entries));
}
