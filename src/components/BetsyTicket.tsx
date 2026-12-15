import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { callFn, notify, supabase } from "../lib/supabase";
import { loadMatches } from "../lib/data";
import { bookName, errorText, fmtOdds, oddOf, outcomeShort, pickLabel, whenShort } from "../lib/format";
import { LEVELS, planTicket, totalOf, type Level } from "../lib/betsyTicket";
import type { Book, Brief, MatchEvent, Outcome } from "../lib/types";
import { Icon, Sheet, useToast } from "./ui";

type Leg = { ev: MatchEvent; pick: Outcome; odd: number; w: number; conf: string | null };

const CONF_W: Record<string, number> = { forte: 3, moyenne: 2, faible: 1 };
const shuffle = <T,>(a: T[]) => a.map((x) => [Math.random(), x] as const).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
const favourite = (ev: MatchEvent, book: Book): Outcome =>
  (["1", "X", "2"] as Outcome[]).reduce((b, o) => ((oddOf(ev.odds, book, o) ?? 99) < (oddOf(ev.odds, book, b) ?? 99) ? o : b), "1" as Outcome);

export default function BetsyTicket({ groupId, me, book, onClose }: { groupId: string; me: string; book: Book; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [level, setLevel] = useState<Level>(LEVELS[0]);
  const [state, setState] = useState<"pick" | "working" | "review" | "saving">("pick");
  const [progress, setProgress] = useState("");
  const [legs, setLegs] = useState<Leg[]>([]);
  const pool = useRef<Leg[] | null>(null);

  // Réunit les matchs des 3 prochains jours et l'analyse de Betsy pour chacun (les analyses manquantes sont demandées)
  async function buildPool(): Promise<Leg[]> {
    const now = Date.now();
    const all = (await loadMatches(book, {})).filter((e) => {
      const k = Date.parse(e.commence_time);
      return k > now + 30 * 60000 && k < now + 72 * 3600000 && (["1", "X", "2"] as Outcome[]).every((o) => oddOf(e.odds, book, o));
    });
    const { data } = await supabase.from("match_briefs").select("event_id, data").in("event_id", all.map((e) => e.id));
    const briefs = new Map<string, Brief>((data ?? []).map((r: any) => [r.event_id, r.data as Brief]));
    const missing = shuffle(all.filter((e) => !briefs.has(e.id))).slice(0, Math.max(0, 18 - briefs.size));
    let done = 0, off = false;
    const work = [...missing];
    const worker = async () => {
      for (let e = work.shift(); e && !off; e = work.shift()) {
        try {
          const r = await callFn<{ brief: Brief | null; reason?: string }>("match-brief", {
            body: { event_id: e.id, home: e.home_team, away: e.away_team, league: e.league, country: e.country, kickoff: e.commence_time },
          });
          if (r.reason === "no_key") off = true;
          else if (r.brief) briefs.set(e.id, r.brief);
        } catch { /* on passe au suivant */ }
        setProgress(`Betsy analyse les matchs… ${++done}/${missing.length}`);
      }
    };
    setProgress(missing.length ? `Betsy analyse les matchs… 0/${missing.length}` : "Betsy compose ton ticket…");
    await Promise.all([worker(), worker()]);
    const out: Leg[] = [];
    for (const e of all) {
      const b = briefs.get(e.id);
      if (!b) continue; // uniquement les matchs analysés par Betsy
      const odd = oddOf(e.odds, book, b.pick);
      if (odd) out.push({ ev: e, pick: b.pick, odd, w: CONF_W[b.confidence] ?? 1, conf: b.confidence });
    }
    return out;
  }

  async function generate() {
    setState("working");
    try {
      if (!pool.current) pool.current = await buildPool();
      setProgress("Betsy compose ton ticket…");
      const cands = pool.current;
      const plan = planTicket(cands.map((c) => ({ id: c.ev.id, odd: c.odd, w: c.w })), level.min, level.max);
      if (!plan) {
        toast(cands.length < 4 ? "Pas assez de matchs analysés pour le moment : réessaie plus tard." : "Je n'ai pas trouvé de combinaison pour ce niveau : essaie un autre niveau.");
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
    const title = `${date.charAt(0).toUpperCase()}${date.slice(1)} · ${level.name}`;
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
            Betsy compose une base de combiné avec ses pronostics sur les matchs des 3 prochains jours. Choisis ton niveau de cote, puis modifie le ticket à ta guise.
          </p>
          <div className="mode-choice">
            {LEVELS.map((l) => (
              <button key={l.key} className={level.key === l.key ? "on-level" : ""} aria-pressed={level.key === l.key} onClick={() => setLevel(l)}>
                <span className="grow"><b>{l.name}</b><small>{l.hint}</small></span>
                {level.key === l.key && <Icon name="check" size={20} />}
              </button>
            ))}
          </div>
          <button className="btn primary block big" style={{ marginTop: 14 }} onClick={generate}><Icon name="spark" /> Générer</button>
        </>
      )}
      {state === "working" && <p className="muted" style={{ padding: "20px 0", textAlign: "center" }}>{progress || "Un instant…"}</p>}
      {(state === "review" || state === "saving") && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>
            {level.name} · {legs.length} matchs · cote totale <b>{fmtOdds(total)}</b> chez {bookName(book)}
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
