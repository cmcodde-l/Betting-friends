import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/format";
import { Avatar, Crumbs, Icon, Loading, useToast } from "../components/ui";
import { useGroup } from "./GroupLayout";

type Row = {
  user_id: string | null; picks: number; finished: number; correct: number;
  compared: number; agreed: number; disagreed_finished: number; you_right: number; betsy_right: number;
};
type Period = "week" | "month" | "all";
const PERIODS: [Period, string][] = [["week", "Semaine"], ["month", "Mois"], ["all", "Saison"]];

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
const since = (p: Period) => (p === "all" ? null : new Date(Date.now() - (p === "week" ? 7 : 30) * 86400000).toISOString());

export default function Leaderboard() {
  const { group, who } = useGroup();
  const { session } = useAuth();
  const toast = useToast();
  const me = session!.user.id;
  const [period, setPeriod] = useState<Period>("month");
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    setRows(null);
    supabase.rpc("group_leaderboard", { p_group: group.id, p_since: since(period) }).then(({ data, error }) => {
      if (error) {
        toast(errorText(error));
        return setRows([]);
      }
      setRows((data ?? []) as Row[]);
    });
  }, [group.id, period, toast]);

  const board = useMemo(() => {
    const list = (rows ?? []).map((r) => ({ ...r, rate: pct(r.correct, r.finished) }));
    return list.sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.correct - a.correct || b.finished - a.finished);
  }, [rows]);
  const mine = board.find((r) => r.user_id === me);
  const empty = rows !== null && board.every((r) => r.finished === 0);

  return (
    <div className="screen">
      <Crumbs items={[{ label: "Mes groupes", to: "/" }, { label: group.name, to: `/g/${group.id}` }, { label: "Classement" }]} />
      <header className="bar">
        <Link to={`/g/${group.id}`} className="icon-btn" aria-label="Retour au groupe"><Icon name="back" /></Link>
        <h1 className="bar-title"><span className="name">Classement</span></h1>
      </header>
      <div className="filters" role="tablist" aria-label="Période">
        {PERIODS.map(([p, label]) => (
          <button key={p} role="tab" aria-selected={period === p} className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>{label}</button>
        ))}
      </div>

      <main className="scroll pad">
        {rows === null ? (
          <Loading />
        ) : (
          <>
            {mine && mine.compared > 0 && (
              <section className="duel">
                <div className="duel-head"><span className="duel-spark">✦</span> Duel avec Betsy</div>
                <div className="duel-big">{pct(mine.agreed, mine.compared)} %</div>
                <p className="duel-sub">de tes pronos sont ceux de Betsy ({mine.agreed} sur {mine.compared})</p>
                {mine.disagreed_finished > 0 ? (
                  <p className="duel-line">
                    Quand tu la contredis : tu avais raison <b>{mine.you_right}</b> fois, elle <b>{mine.betsy_right}</b> sur {mine.disagreed_finished}.
                  </p>
                ) : (
                  <p className="duel-line muted">Pas encore de désaccord terminé avec elle.</p>
                )}
              </section>
            )}

            {empty ? (
              <div className="empty">
                <h3>Le classement arrive</h3>
                <p>Il se remplit dès que des matchs de tickets verrouillés sont terminés.</p>
              </div>
            ) : (
              <ol className="lb">
                {board.map((r, i) => {
                  const isBetsy = r.user_id === null;
                  const w = isBetsy ? null : who(r.user_id);
                  const agree = pct(r.agreed, r.compared);
                  return (
                    <li key={r.user_id ?? "betsy"} className={`lb-row${r.user_id === me ? " me" : ""}${isBetsy ? " betsy" : ""}`}>
                      <span className="lb-rank">{i + 1}</span>
                      {isBetsy ? <span className="lb-betsy" aria-hidden="true">✦</span> : <Avatar emoji={w!.emoji} color={w!.color} size={34} />}
                      <div className="lb-main">
                        <span className="lb-name">{isBetsy ? "Betsy" : w!.name}{r.user_id === me ? " (toi)" : ""}</span>
                        <span className="lb-sub">
                          {r.finished > 0 ? `${r.correct} juste${r.correct > 1 ? "s" : ""} sur ${r.finished}` : isBetsy ? "Aucun match comparé" : "Aucun match terminé"}
                          {!isBetsy && agree !== null && ` · ${agree} % comme Betsy`}
                        </span>
                      </div>
                      <span className="lb-rate">{r.rate === null ? "—" : `${r.rate} %`}</span>
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="muted small lb-note">
              Ne comptent que les matchs des tickets verrouillés, jugés sur le résultat final. La recommandation de Betsy retenue est celle en vigueur au verrouillage du ticket ; sans analyse à ce moment-là, le match n'entre pas dans la comparaison.
            </p>
          </>
        )}
      </main>
    </div>
  );
}
