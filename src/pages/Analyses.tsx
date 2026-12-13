import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import type { Fixture } from "../lib/types";
import { dayLabel } from "../lib/format";
import { FixtureList, useFixtures } from "../components/FixturePicker";
import { Empty, Loading, TopBar } from "../components/ui";
import { GroupHeaderRight, useGroup } from "./GroupLayout";

export default function Analyses() {
  const { group } = useGroup();
  const nav = useNavigate();
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const { list, loading, error, enabled } = useFixtures(offset, q, all);
  const [ours, setOurs] = useState<Fixture[]>([]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("selections")
        .select("fixture:fixtures(*), tickets!inner(group_id)")
        .eq("tickets.group_id", group.id)
        .eq("status", "pending")
        .not("fixture_id", "is", null)
        .limit(200);
      const map = new Map<number, Fixture>();
      for (const r of (data ?? []) as any[]) if (r.fixture) map.set(r.fixture.id, r.fixture);
      setOurs([...map.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff)));
    })();
  }, [group.id]);

  const open = (f: Fixture) => nav(`/g/${group.id}/m/${f.id}`);

  return (
    <>
      <TopBar title="Analyses" sub="Forme, absents, calendrier et idées de paris" right={<GroupHeaderRight />} />
      <main className="content">
        {!enabled ? (
          <Empty icon="🔎" title="Analyses bientôt dispo">
            <p>Les analyses de match s'activent dès que la clé API-Football est ajoutée côté serveur.</p>
          </Empty>
        ) : (
          <>
            {ours.length > 0 && (
              <>
                <h2 className="section-title" style={{ marginTop: 4 }}>Les matchs de vos tickets</h2>
                <FixtureList list={ours} onPick={open} />
              </>
            )}
            <h2 className="section-title">Programme</h2>
            <div className="chips" style={{ marginBottom: 10 }}>
              {[0, 1, 2, 3, 4, 5, 6].map((o) => (
                <button key={o} className={`chip ${offset === o ? "on" : ""}`} onClick={() => setOffset(o)}>{dayLabel(o)}</button>
              ))}
            </div>
            <div className="row" style={{ marginBottom: 6 }}>
              <input className="input grow" placeholder="Chercher une équipe" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className={`chip ${all ? "on" : ""}`} onClick={() => setAll(!all)}>Tous les championnats</button>
            </div>
            {error && <div className="error">{error}</div>}
            {loading ? <Loading /> : list.length === 0 ? <p className="muted center" style={{ marginTop: 24 }}>Pas de match dans les grands championnats ce jour-là.</p> : <FixtureList list={list} onPick={open} />}
          </>
        )}
        <p className="footer-note">Analyses indicatives : aucun pari n'est sûr. Joue avec modération.</p>
      </main>
    </>
  );
}
