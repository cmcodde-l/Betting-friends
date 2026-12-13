import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { loadGroupTickets, useRealtime } from "../lib/data";
import { useUserId } from "../lib/auth";
import type { Ticket } from "../lib/types";
import { errorText, fmtEuros, fmtOdds, fmtPct, lostByOne, MARKET_LABEL } from "../lib/format";
import { Avatar, Loading, TopBar } from "../components/ui";
import { GroupHeaderRight, useGroup } from "./GroupLayout";

type Row = {
  user_id: string;
  display_name: string;
  avatar_emoji: string;
  tickets_settled: number;
  tickets_won: number;
  tickets_lost: number;
  tickets_pending: number;
  win_rate: number | null;
  roi: number | null;
  profit: number | null;
  best_odds_won: number | null;
  times_copied: number;
  copies_won: number;
  copies_settled: number;
};

const isWin = (t: Ticket) => t.status === "won" || t.status === "cashout";

function streakOf(list: Ticket[]): { kind: "won" | "lost" | null; n: number } {
  const settled = list
    .filter((t) => t.status === "won" || t.status === "lost" || t.status === "cashout")
    .sort((a, b) => (b.settled_at ?? b.created_at).localeCompare(a.settled_at ?? a.created_at));
  if (!settled.length) return { kind: null, n: 0 };
  const first = isWin(settled[0]) ? "won" : "lost";
  let n = 0;
  for (const t of settled) {
    if ((isWin(t) ? "won" : "lost") !== first) break;
    n++;
  }
  return { kind: first, n };
}

function breakdown(list: Ticket[], key: (t: Ticket) => string | null) {
  const map = new Map<string, { n: number; won: number; staked: number; net: number; withMoney: number }>();
  for (const t of list) {
    if (t.status === "pending") continue;
    const k = key(t);
    if (!k) continue;
    const e = map.get(k) ?? { n: 0, won: 0, staked: 0, net: 0, withMoney: 0 };
    e.n++;
    if (isWin(t)) e.won++;
    const m = t.ticket_money;
    if (m?.stake && m.payout !== null && m.payout !== undefined) {
      e.staked += Number(m.stake);
      e.net += Number(m.payout) - Number(m.stake);
      e.withMoney++;
    }
    map.set(k, e);
  }
  return [...map.entries()].sort((a, b) => b[1].n - a[1].n);
}

function oddsBucket(t: Ticket): string | null {
  const o = Number(t.total_odds);
  if (!o) return null;
  if (o < 1.5) return "Moins de 1,5";
  if (o < 2.2) return "1,5 à 2,2";
  if (o < 5) return "2,2 à 5";
  if (o < 20) return "5 à 20";
  return "20 et plus";
}

function Bars({ rows }: { rows: ReturnType<typeof breakdown> }) {
  if (!rows.length) return <p className="small muted">Pas encore de ticket terminé.</p>;
  return (
    <div className="bars">
      {rows.map(([k, e]) => {
        const rate = e.won / e.n;
        return (
          <div key={k} className="bar-row">
            <span className="small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{k}</span>
            <div className="track"><div className="fill" style={{ width: `${Math.max(3, rate * 100)}%` }} /></div>
            <span className="small" style={{ textAlign: "right" }}>
              {e.won}/{e.n}
              {e.withMoney > 0 && <span style={{ color: e.net >= 0 ? "var(--lime)" : "var(--red)" }}> {fmtEuros(e.net, true)}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function Stats() {
  const { group, names } = useGroup();
  const me = useUserId();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [tab, setTab] = useState<"roi" | "rate" | "copies">("roi");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data, error }, list] = await Promise.all([supabase.rpc("group_stats", { p_group: group.id }), loadGroupTickets(group.id)]);
    if (error) setError(errorText(error));
    setRows((data ?? []) as Row[]);
    setTickets(list);
  }, [group.id]);

  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);
  useRealtime(`stats-${group.id}`, [{ table: "tickets", filter: `group_id=eq.${group.id}`, event: "UPDATE" }], load);

  const personal = useMemo(() => tickets.filter((t) => !t.is_collective), [tickets]);
  const mine = useMemo(() => personal.filter((t) => t.user_id === me), [personal, me]);

  const badges = useMemo(() => {
    const b = new Map<string, string[]>();
    const add = (uid: string | undefined, label: string) => {
      if (!uid) return;
      b.set(uid, [...(b.get(uid) ?? []), label]);
    };
    const list = rows ?? [];
    const sniper = [...list].filter((r) => r.tickets_settled >= 5 && r.win_rate !== null).sort((a, b) => (b.win_rate ?? 0) - (a.win_rate ?? 0))[0];
    add(sniper?.user_id, "🎯 Sniper");
    const romantic = [...list].filter((r) => r.best_odds_won).sort((a, b) => Number(b.best_odds_won) - Number(a.best_odds_won))[0];
    add(romantic?.user_id, "🎰 Romantique");
    const adviser = [...list].filter((r) => r.copies_won > 0).sort((a, b) => b.copies_won - a.copies_won)[0];
    add(adviser?.user_id, "🧠 Conseiller");
    const blackCat = new Map<string, number>();
    const shame = new Map<string, number>();
    for (const t of personal) {
      if (t.status === "lost" && (t.ticket_follows ?? []).some((f) => f.kind === "follow")) blackCat.set(t.user_id, (blackCat.get(t.user_id) ?? 0) + 1);
      if (lostByOne(t)) shame.set(t.user_id, (shame.get(t.user_id) ?? 0) + 1);
    }
    const cat = [...blackCat.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0];
    add(cat?.[0], "🐈‍⬛ Chat noir");
    const king = [...shame.entries()].sort((a, b) => b[1] - a[1])[0];
    add(king?.[0], "💀 Roi du « presque »");
    for (const r of list) {
      const s = streakOf(personal.filter((t) => t.user_id === r.user_id));
      if (s.kind === "won" && s.n >= 3) add(r.user_id, `🔥 ${s.n} d'affilée`);
    }
    return b;
  }, [rows, personal]);

  const ranked = useMemo(() => {
    const list = [...(rows ?? [])];
    const v = (r: Row) => (tab === "roi" ? r.roi : tab === "rate" ? r.win_rate : r.copies_settled ? r.copies_won / r.copies_settled : null);
    return list.sort((a, b) => (v(b) ?? -99) - (v(a) ?? -99) || b.tickets_settled - a.tickets_settled);
  }, [rows, tab]);

  const my = useMemo(() => {
    const settled = mine.filter((t) => t.status !== "pending");
    const withMoney = settled.filter((t) => t.ticket_money?.stake && t.ticket_money.payout !== null && t.ticket_money.payout !== undefined);
    const staked = withMoney.reduce((s, t) => s + Number(t.ticket_money!.stake), 0);
    const net = withMoney.reduce((s, t) => s + Number(t.ticket_money!.payout) - Number(t.ticket_money!.stake), 0);
    return {
      settled: settled.length,
      won: settled.filter(isWin).length,
      staked,
      net,
      roi: staked > 0 ? net / staked : null,
      streak: streakOf(mine),
      byOne: mine.filter(lostByOne).length,
    };
  }, [mine]);

  const shameWall = personal.filter(lostByOne).slice(0, 8);

  if (rows === null) return <><TopBar title="Stats" right={<GroupHeaderRight />} /><Loading /></>;

  return (
    <>
      <TopBar title="Stats" sub={group.name} right={<GroupHeaderRight />} />
      <main className="content">
        {error && <div className="error">{error}</div>}
        <h2 className="section-title" style={{ marginTop: 6 }}>Classement</h2>
        <div className="chips" style={{ marginBottom: 12 }}>
          <button className={`chip ${tab === "roi" ? "on" : ""}`} onClick={() => setTab("roi")}>Rentabilité (ROI)</button>
          <button className={`chip ${tab === "rate" ? "on" : ""}`} onClick={() => setTab("rate")}>Réussite</button>
          <button className={`chip ${tab === "copies" ? "on" : ""}`} onClick={() => setTab("copies")}>Meilleur conseiller</button>
        </div>
        {ranked.map((r, i) => (
          <div key={r.user_id} className="rank">
            <div className="pos">{i + 1}</div>
            <Avatar emoji={r.avatar_emoji} />
            <div className="main">
              <b>{r.display_name}{r.user_id === me ? " (toi)" : ""}</b>
              <span>
                {r.tickets_won}/{r.tickets_settled} gagnés
                {r.best_odds_won ? ` · record ${fmtOdds(r.best_odds_won)}` : ""}
                {r.profit !== null && r.profit !== undefined ? ` · ${fmtEuros(r.profit, true)}` : ""}
              </span>
              {(badges.get(r.user_id) ?? []).length > 0 && (
                <div className="badges">{badges.get(r.user_id)!.map((b) => <span key={b} className="badge">{b}</span>)}</div>
              )}
            </div>
            <div className="val">
              {tab === "roi" ? fmtPct(r.roi, true) : tab === "rate" ? fmtPct(r.win_rate) : `${r.copies_won}/${r.copies_settled}`}
              <small>{tab === "roi" ? "ROI" : tab === "rate" ? "réussite" : "copies gagnantes"}</small>
            </div>
          </div>
        ))}
        <p className="tiny faint">Le ROI ne compte que les tickets avec une mise renseignée. Les montants ne s'affichent que pour ceux qui les montrent.</p>

        <h2 className="section-title">Mes stats</h2>
        <div className="kpis">
          <div className="kpi"><div className="v">{my.won}/{my.settled}</div><div className="l">tickets gagnés</div></div>
          <div className="kpi"><div className={`v ${my.roi === null ? "" : my.roi >= 0 ? "pos" : "neg"}`}>{fmtPct(my.roi, true)}</div><div className="l">ROI</div></div>
          <div className="kpi"><div className={`v ${!my.staked ? "" : my.net >= 0 ? "pos" : "neg"}`}>{my.staked ? fmtEuros(my.net, true) : "–"}</div><div className="l">bilan</div></div>
          <div className="kpi"><div className="v">{my.streak.n || "–"}</div><div className="l">{my.streak.kind === "won" ? "victoires d'affilée" : my.streak.kind === "lost" ? "défaites d'affilée" : "série"}</div></div>
          <div className="kpi"><div className="v">{my.staked ? fmtEuros(my.staked) : "–"}</div><div className="l">misés (terminés)</div></div>
          <div className="kpi"><div className="v">{my.byOne}</div><div className="l">perdus à 1 sélection</div></div>
        </div>

        <h3 className="section-title" style={{ fontSize: 16 }}>Par type de pari</h3>
        <Bars rows={breakdown(mine, (t) => (t.kind === "combine" ? `Combiné ${Math.min(t.selections?.length ?? 2, 5)}${(t.selections?.length ?? 0) >= 5 ? "+" : ""} sél.` : t.kind === "systeme" ? "Système" : MARKET_LABEL[t.selections?.[0]?.market ?? "other"]))} />
        <h3 className="section-title" style={{ fontSize: 16 }}>Par tranche de cote</h3>
        <Bars rows={breakdown(mine, oddsBucket)} />
        <h3 className="section-title" style={{ fontSize: 16 }}>Par sport</h3>
        <Bars rows={breakdown(mine, (t) => { const s = [...new Set((t.selections ?? []).map((x) => x.sport))]; return s.length === 1 ? s[0] : "multi-sports"; })} />
        <h3 className="section-title" style={{ fontSize: 16 }}>Par bookmaker</h3>
        <Bars rows={breakdown(mine, (t) => t.bookmaker)} />

        <h2 className="section-title">💀 Le mur du « presque »</h2>
        {shameWall.length === 0 ? (
          <p className="small muted">Aucun ticket perdu à une sélection près… pour l'instant.</p>
        ) : (
          shameWall.map((t) => {
            const culprit = (t.selections ?? []).find((s) => s.status === "lost");
            return (
              <Link key={t.id} to={`/g/${group.id}/t/${t.copied_from ?? t.id}`} className="list-item">
                <Avatar emoji={names.get(t.user_id)?.emoji} />
                <div className="grow">
                  <b>{names.get(t.user_id)?.name ?? "?"} · cote {fmtOdds(t.total_odds)}</b>
                  <span className="small muted">Trahi par « {culprit?.label} » ({culprit?.event_label})</span>
                </div>
              </Link>
            );
          })
        )}
      </main>
    </>
  );
}
