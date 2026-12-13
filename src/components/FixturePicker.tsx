import { useEffect, useState } from "react";
import { callFn } from "../lib/supabase";
import type { Fixture } from "../lib/types";
import { dayKey, dayLabel, errorText, liveText } from "../lib/format";
import { Loading, Sheet, TeamLine } from "./ui";

export function useFixtures(offset: number, q: string, all = false) {
  const [list, setList] = useState<Fixture[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const r = await callFn<{ fixtures: Fixture[]; football_data: boolean }>("fixtures", {
          query: { date: dayKey(offset), q: q.trim() || undefined, all: all ? 1 : undefined },
        });
        if (!alive) return;
        setEnabled(r.football_data);
        setList(r.fixtures ?? []);
        setError(null);
      } catch (e) {
        if (alive) setError(errorText(e));
      } finally {
        if (alive) setLoading(false);
      }
    }, q ? 350 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [offset, q, all]);
  return { list, loading, error, enabled };
}

export function FixtureList({ list, onPick }: { list: Fixture[]; onPick: (f: Fixture) => void }) {
  const groups: { key: string; name: string; logo: string | null; items: Fixture[] }[] = [];
  for (const f of list) {
    const key = `${f.league_id}`;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, name: `${f.league_name ?? "Autre"}${f.league_country && f.league_country !== "World" ? ` · ${f.league_country}` : ""}`, logo: (f as any).league_logo ?? null, items: [] }));
    g.items.push(f);
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g.key}>
          <div className="league-title">
            {g.logo && <img src={g.logo} alt="" loading="lazy" />}
            {g.name}
          </div>
          {g.items.map((f) => (
            <button key={f.id} className="fixture-row" onClick={() => onPick(f)}>
              <span className="time">
                {new Date(f.kickoff).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}
              </span>
              <span className="teams">
                <TeamLine name={f.home_name} logo={f.home_logo} />
                <TeamLine name={f.away_name} logo={f.away_logo} />
              </span>
              <span className="small" style={{ color: "var(--amber)", fontWeight: 700 }}>{liveText(f) ?? "›"}</span>
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

export default function FixturePicker({ onPick, onClose, initialQuery = "" }: { onPick: (f: Fixture) => void; onClose: () => void; initialQuery?: string }) {
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState(initialQuery);
  const { list, loading, error, enabled } = useFixtures(offset, q);
  return (
    <Sheet title="Choisir le match" onClose={onClose}>
      <div className="chips" style={{ marginBottom: 10 }}>
        {[-1, 0, 1, 2, 3, 4, 5, 6].map((o) => (
          <button key={o} className={`chip ${offset === o ? "on" : ""}`} onClick={() => setOffset(o)}>
            {o === -1 ? "Hier" : dayLabel(o)}
          </button>
        ))}
      </div>
      <input className="input" placeholder="Rechercher une équipe (ex. Lens)" value={q} onChange={(e) => setQ(e.target.value)} />
      {!enabled && <p className="note" style={{ marginTop: 12 }}>Le suivi automatique des matchs n'est pas encore activé (clé API-Football à ajouter).</p>}
      {error && <div className="error">{error}</div>}
      {loading ? <Loading /> : list.length === 0 && enabled ? <p className="muted center" style={{ marginTop: 20 }}>Aucun match trouvé ce jour-là.</p> : <FixtureList list={list} onPick={onPick} />}
    </Sheet>
  );
}
