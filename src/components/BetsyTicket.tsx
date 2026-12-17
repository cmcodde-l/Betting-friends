import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { notify, supabase } from "../lib/supabase";
import { bookName, errorText, fmtOdds, oddOf, outcomeShort, pickLabel, whenShort } from "../lib/format";
import { planByMin, totalOf, MAX_LEGS, MIN_LEGS, type Cand } from "../lib/betsyTicket";
import type { Book, MatchEvent, Outcome } from "../lib/types";
import { Icon, Sheet, useToast } from "./ui";
import { ENGINES, readEngine, tableOf } from "../lib/engine";

const fmtNum = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
type Leg = { ev: MatchEvent; pick: Outcome; odd: number; second: boolean; conf: string | null };
type PoolItem = { ev: MatchEvent; conf: string | null; opts: { pick: Outcome; odd: number; p: number }[] };


export default function BetsyTicket({ groupId, me, book, onClose }: { groupId: string; me: string; book: Book; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [minOdds, setMinOdds] = useState("20");
  const [count, setCount] = useState(4);
  const minVal = Math.min(Math.max(Number(minOdds.replace(",", ".")) || 0, 0), 100000);
  const perLeg = minVal > 1 ? Math.pow(minVal, 1 / count) : 1;
  const [state, setState] = useState<"pick" | "working" | "review" | "saving">("pick");
  const [progress, setProgress] = useState("");
  const [legs, setLegs] = useState<Leg[]>([]);
  const pool = useRef<PoolItem[] | null>(null);

  // Les pronos de Betsy (probabilités enregistrées avant le match) pour les 2 prochains jours, avec la cote de ton bookmaker
  async function buildPool(): Promise<PoolItem[]> {
    const now = Date.now();
    setProgress("Betsy relit ses pronos…");
    const { data: pr, error } = await supabase.from(tableOf(readEngine())).select("event_id, pick, p1, px, p2, confidence")
      .is("outcome", null).gt("kickoff", new Date(now + 30 * 60000).toISOString()).lt("kickoff", new Date(now + 72 * 3600000).toISOString()).limit(150);
    if (error) throw error;
    const rows = (pr ?? []) as { event_id: string; pick: Outcome; p1: number; px: number; p2: number; confidence: string | null }[];
    if (!rows.length) return [];
    const { data: evs } = await supabase.from("odds_events").select("id, league, country, commence_time, home_team, away_team, odds").in("id", rows.map((r) => r.event_id));
    const byId = new Map<string, MatchEvent>(((evs ?? []) as MatchEvent[]).map((e) => [e.id, e]));
    const out: PoolItem[] = [];
    for (const r of rows) {
      const ev = byId.get(r.event_id);
      if (!ev) continue;
      const prob = (o: Outcome) => Number(o === "1" ? r.p1 : o === "2" ? r.p2 : r.px);
      const first = oddOf(ev.odds, book, r.pick);
      if (!first) continue;
      const opts = [{ pick: r.pick, odd: first, p: prob(r.pick) }];
      // 2e choix : l'autre issue la plus probable selon Betsy
      const others = (["1", "X", "2"] as Outcome[]).filter((o) => o !== r.pick).sort((a, b) => prob(b) - prob(a));
      for (const o of others) {
        const od = oddOf(ev.odds, book, o);
        if (od) { opts.push({ pick: o, odd: od, p: prob(o) }); break; }
      }
      out.push({ ev, conf: r.confidence, opts });
    }
    return out;
  }

  async function generate() {
    setState("working");
    try {
      if (!pool.current) pool.current = await buildPool();
      setProgress("Betsy compose ton ticket…");
      if (minVal < 2) {
        toast("Mets une cote minimum d'au moins 2.");
        return setState("pick");
      }
      const cands: Cand[] = pool.current.map((c) => ({ id: c.ev.id, opts: c.opts.map((o) => ({ pick: o.pick, odd: o.odd, p: o.p })) }));
      const { legs: plan, maxFound } = planByMin(cands, count, minVal);
      if (!plan) {
        toast(pool.current.length < count
          ? `Betsy n'a que ${pool.current.length} prono${pool.current.length > 1 ? "s" : ""} à proposer pour le moment : baisse le nombre de matchs ou reviens plus tard.`
          : `Avec ${count} matchs, je n'atteins que ${fmtNum(Math.floor(maxFound * 100) / 100)}. Ajoute des matchs ou baisse la cote minimum.`);
        return setState("pick");
      }
      const byId = new Map(pool.current.map((c) => [c.ev.id, c]));
      setLegs(plan.map((p) => ({ ev: byId.get(p.id)!.ev, pick: p.opt.pick as Outcome, odd: p.opt.odd, second: p.second, conf: byId.get(p.id)!.conf }))
        .sort((a, b) => Date.parse(a.ev.commence_time) - Date.parse(b.ev.commence_time)));
      setState("review");
    } catch (e) {
      toast(errorText(e));
      setState("pick");
    }
  }

  async function create() {
    setState("saving");
    const date = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" });
    const title = `${date.charAt(0).toUpperCase()}${date.slice(1)} · Betsy`;
    const { data: t, error } = await supabase.from("shared_tickets").insert({ group_id: groupId, created_by: me, title, mode: "open" }).select("id").single();
    if (error) {
      toast(errorText(error));
      return setState("review");
    }
    const rows = legs.map((l) => ({
      ticket_id: t.id, event_id: l.ev.id, home: l.ev.home_team, away: l.ev.away_team, league: l.ev.league, country: l.ev.country,
      kickoff: l.ev.commence_time, odds: l.ev.odds, pick: l.pick, market: "1x2", result: "pending", added_by: me,
    }));
    const { error: e2 } = await supabase.from("shared_picks").insert(rows);
    if (e2) {
      await supabase.from("shared_tickets").delete().eq("id", t.id);
      toast(errorText(e2));
      return setState("review");
    }
    notify("shared_ticket", t.id);
    toast("Ticket créé : modifie-le avant le verrouillage");
    onClose();
    nav(`/g/${groupId}/t/${t.id}`);
  }

  const total = totalOf(legs);
  return (
    <Sheet title="Ticket Betsy" onClose={onClose}>
      {state === "pick" && (
        <>
          <p className="muted small" style={{ marginBottom: 12 }}>
            Betsy compose une base de combiné à partir des pronos du modèle choisi dans « Mes pronos » (actuellement : {ENGINES.find((e) => e.value === readEngine())!.label}). Dis-lui la cote minimum et le nombre de matchs : elle part de ses choix les plus sûrs et passe à un 2e choix, plus risqué, quand il faut monter la cote.
          </p>
          <div className="gauge">
            <label className="gauge-label" htmlFor="min-odds">Cote minimum</label>
            <input id="min-odds" className="gauge-input" inputMode="decimal" value={minOdds} onChange={(e) => setMinOdds(e.target.value.replace(/[^\d.,]/g, "").slice(0, 7))} />
            <div className="gauge-chips">
              {[10, 50, 100, 500, 1000].map((v) => (
                <button key={v} className={minVal === v ? "on" : ""} onClick={() => setMinOdds(String(v))}>{v >= 1000 ? "1 000" : v}</button>
              ))}
            </div>
            <div className="gauge-sep" />
            <span className="gauge-label">Nombre de matchs</span>
            <div className="count-step">
              <button aria-label="Un match de moins" disabled={count <= MIN_LEGS} onClick={() => setCount((c) => Math.max(MIN_LEGS, c - 1))}>−</button>
              <b>{count}</b>
              <button aria-label="Un match de plus" disabled={count >= MAX_LEGS} onClick={() => setCount((c) => Math.min(MAX_LEGS, c + 1))}>+</button>
            </div>
            <p className="gauge-range">{minVal > 1 ? `Environ ${fmtNum(Math.round(perLeg * 100) / 100)} de cote par match en moyenne` : "Choisis une cote minimum"}</p>
          </div>
          <button className="btn primary block big" style={{ marginTop: 14 }} onClick={generate}><Icon name="spark" /> Générer</button>
        </>
      )}
      {state === "working" && <p className="muted" style={{ padding: "20px 0", textAlign: "center" }}>{progress || "Un instant…"}</p>}
      {(state === "review" || state === "saving") && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>
            Cote min. {fmtNum(minVal)} · {legs.length} matchs · cote totale <b>{fmtOdds(total)}</b> chez {bookName(book)}
          </p>
          <ul className="imp-list">
            {legs.map((l) => (
              <li key={l.ev.id} className="imp-row">
                <div className="imp-line">
                  <span className="grow">
                    <b>{l.ev.home_team} – {l.ev.away_team}</b>
                    <small className="muted">
                      {pickLabel({ pick: l.pick, home: l.ev.home_team, away: l.ev.away_team })} ({outcomeShort(l.pick)}) · {whenShort(l.ev.commence_time)}
                    </small>
                    <small className={`imp-tag${l.second ? " risky" : ""}`}>{l.second ? "2e choix de Betsy · plus risqué" : `Confiance ${l.conf}`}</small>
                  </span>
                  <span className="imp-odds">{fmtOdds(l.odd)}</span>
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small" style={{ marginBottom: 12 }}>Une suggestion, pas une garantie : plus la cote est haute, moins le ticket a de chances de passer.</p>
          <div className="row-btns">
            <button className="btn ghost" onClick={generate} disabled={state === "saving"}>Une autre idée</button>
            <button className="btn primary" onClick={create} disabled={state === "saving"}>{state === "saving" ? "Création…" : "Créer le ticket"}</button>
          </div>
        </>
      )}
    </Sheet>
  );
}
