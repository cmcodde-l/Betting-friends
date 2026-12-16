import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { notify, supabase } from "../lib/supabase";
import { bookName, errorText, fmtOdds, oddOf, outcomeShort, pickLabel, whenShort } from "../lib/format";
import { planTicket, totalOf, posToOdds, oddsToPos, TICKS } from "../lib/betsyTicket";
import type { Book, MatchEvent, Outcome } from "../lib/types";
import { Icon, Sheet, useToast } from "./ui";

const fmtNum = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
type Leg = { ev: MatchEvent; pick: Outcome; odd: number; w: number; conf: string | null };


export default function BetsyTicket({ groupId, me, book, onClose }: { groupId: string; me: string; book: Book; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [pos, setPos] = useState(() => oddsToPos(100));
  const target = posToOdds(pos);
  const top = pos >= 1000;
  const lo = Math.round(target * 0.8 * 100) / 100, hi = top ? Infinity : Math.round(target * 1.2 * 100) / 100;
  const [state, setState] = useState<"pick" | "working" | "review" | "saving">("pick");
  const [progress, setProgress] = useState("");
  const [legs, setLegs] = useState<Leg[]>([]);
  const pool = useRef<Leg[] | null>(null);

  // Les pronos de Betsy (probabilités enregistrées avant le match) pour les 2 prochains jours, avec la cote de ton bookmaker
  async function buildPool(): Promise<Leg[]> {
    const now = Date.now();
    setProgress("Betsy relit ses pronos…");
    const { data: pr, error } = await supabase.from("model_predictions").select("event_id, pick, p1, px, p2, confidence")
      .is("outcome", null).gt("kickoff", new Date(now + 30 * 60000).toISOString()).lt("kickoff", new Date(now + 72 * 3600000).toISOString()).limit(150);
    if (error) throw error;
    const rows = (pr ?? []) as { event_id: string; pick: Outcome; p1: number; px: number; p2: number; confidence: string | null }[];
    if (!rows.length) return [];
    const { data: evs } = await supabase.from("odds_events").select("id, league, country, commence_time, home_team, away_team, odds").in("id", rows.map((r) => r.event_id));
    const byId = new Map<string, MatchEvent>(((evs ?? []) as MatchEvent[]).map((e) => [e.id, e]));
    const out: Leg[] = [];
    for (const r of rows) {
      const ev = byId.get(r.event_id);
      if (!ev) continue;
      const odd = oddOf(ev.odds, book, r.pick);
      const prob = r.pick === "1" ? r.p1 : r.pick === "2" ? r.p2 : r.px;
      if (odd) out.push({ ev, pick: r.pick, odd, w: Math.max(Number(prob), 0.05) * 4, conf: r.confidence });
    }
    return out;
  }

  async function generate() {
    setState("working");
    try {
      if (!pool.current) pool.current = await buildPool();
      setProgress("Betsy compose ton ticket…");
      const cands = pool.current;
      const plan = planTicket(cands.map((c) => ({ id: c.ev.id, odd: c.odd, w: c.w })), lo, hi);
      if (!plan) {
        toast(cands.length < 4 ? "Pas assez de pronos pour le moment : Betsy en prépare de nouveaux toutes les 2 heures." : "Je n'ai pas trouvé de combinaison autour de cette cote : essaie une autre cote visée.");
        return setState("pick");
      }
      const byId = new Map(cands.map((c) => [c.ev.id, c]));
      setLegs(plan.map((p) => byId.get(p.id)!).sort((a, b) => Date.parse(a.ev.commence_time) - Date.parse(b.ev.commence_time)));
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
            Betsy compose une base de combiné à partir de ses pronos (voir « Mes pronos »). Fais glisser la jauge jusqu'à la cote que tu vises, puis modifie le ticket à ta guise.
          </p>
          <div className="gauge">
            <span className="gauge-label">Cote visée</span>
            <b className="gauge-val">{top ? "1 000+" : fmtNum(target)}</b>
            <input type="range" min={0} max={1000} step={1} value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label="Cote visée" style={{ ["--p" as string]: `${pos / 10}%` }} />
            <div className="gauge-ticks" aria-hidden="true">
              {TICKS.map((t) => <span key={t} style={{ left: `${oddsToPos(t) / 10}%` }}>{t >= 1000 ? "1 000+" : t}</span>)}
            </div>
            <p className="gauge-range">{top ? `Cote totale à partir de ${fmtNum(lo)}` : `Cote totale entre ${fmtNum(lo)} et ${fmtNum(hi)}`}</p>
          </div>
          <button className="btn primary block big" style={{ marginTop: 14 }} onClick={generate}><Icon name="spark" /> Générer</button>
        </>
      )}
      {state === "working" && <p className="muted" style={{ padding: "20px 0", textAlign: "center" }}>{progress || "Un instant…"}</p>}
      {(state === "review" || state === "saving") && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>
            Cote visée {top ? "1 000+" : fmtNum(target)} · {legs.length} matchs · cote totale <b>{fmtOdds(total)}</b> chez {bookName(book)}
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
                    <small className="imp-tag">Confiance {l.conf}</small>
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
