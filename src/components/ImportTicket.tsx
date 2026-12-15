import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { callFn, notify, supabase } from "../lib/supabase";
import { errorText, fmtEuros, fmtOdds, outcomeShort, whenShort } from "../lib/format";
import { Icon, Sheet, useToast } from "./ui";

type Sel = {
  home: string; away: string; label: string; odds: number | null; competition: string | null;
  market: string; pick: string; line: number | null;
  status: "ok" | "started"; matched: boolean; kickoff: string;
  event: { id: string; league: string | null; country: string | null; commence_time: string; home_team: string; away_team: string; odds: any } | null;
};
type Result = { bookmaker: string | null; stake: number | null; selections: Sel[] };

// Réduit la photo (la capture d'un téléphone fait plusieurs Mo) avant de l'envoyer
async function toJpeg(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

const MARKET_FR: Record<string, string> = { "1x2": "Résultat", double_chance: "Double chance", draw_no_bet: "Remboursé si nul", over_under: "Total de buts", btts: "Les deux marquent", correct_score: "Score exact", other: "Autre pari" };
// Jugé tout seul à la fin du match ? (catalogue + marché connu) Sinon, résultat à saisir à la main.
const auto = (s: Sel) => s.matched && s.market !== "other";

export default function ImportTicket({ groupId, me, onClose }: { groupId: string; me: string; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"pick" | "reading" | "review" | "saving">("pick");
  const [res, setRes] = useState<Result | null>(null);

  async function onFile(f: File | undefined) {
    if (!f) return;
    setState("reading");
    try {
      const r = await callFn<Result>("import-ticket", { body: { image: await toJpeg(f), media_type: "image/jpeg" } });
      setRes(r);
      setState("review");
    } catch (e) {
      toast(errorText(e));
      setState("pick");
    }
  }

  async function create() {
    if (!res || res.selections.length === 0) return;
    setState("saving");
    const date = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" });
    const title = `${date.charAt(0).toUpperCase()}${date.slice(1)}`;
    const { data: t, error } = await supabase.from("shared_tickets").insert({ group_id: groupId, created_by: me, title, mode: "closed", imported: true }).select("id").single();
    if (error) {
      toast(errorText(error));
      return setState("review");
    }
    const seen = new Set<string>();
    const rows = res.selections.flatMap((s) => {
      const e = s.event;
      // Match du catalogue : mêmes données que l'ajout normal ; sinon pari repris tel quel, résultat à la main
      const id = e ? e.id : `import:${crypto.randomUUID()}`;
      if (seen.has(id)) return [];
      seen.add(id);
      return [{
        ticket_id: t.id, event_id: id, home: e?.home_team ?? s.home, away: e?.away_team ?? s.away, league: e?.league ?? s.competition, country: e?.country ?? null,
        kickoff: e?.commence_time ?? s.kickoff, odds: e?.odds ?? {}, pick: s.pick, market: s.market, label: s.label || null, line: s.line, custom_odds: s.odds,
        result: "pending", added_by: me,
      }];
    });
    const { error: e2 } = await supabase.from("shared_picks").insert(rows);
    if (e2) {
      await supabase.from("shared_tickets").delete().eq("id", t.id);
      toast(errorText(e2));
      return setState("review");
    }
    // Ticket déjà joué chez le bookmaker : on reprend la mise lue et on le marque « joué »
    if (res.stake) await supabase.from("shared_stakes").upsert({ ticket_id: t.id, user_id: me, stake: res.stake, played: true, updated_at: new Date().toISOString() });
    notify("shared_ticket", t.id);
    toast(`Ticket recréé : ${rows.length} match${rows.length > 1 ? "s" : ""}`);
    onClose();
    nav(`/g/${groupId}/t/${t.id}`);
  }

  return (
    <Sheet title="Importer un ticket" onClose={onClose}>
      {(state === "pick" || state === "reading") && (
        <>
          <p className="muted small" style={{ marginBottom: 12 }}>
            Choisis la capture ou l'image du pari (Winamax, Betclic, Unibet…). Betsy lit tous les paris du ticket et le recrée ici, sans tout ressaisir.
          </p>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button className="btn primary block big" disabled={state === "reading"} onClick={() => input.current?.click()}>
            {state === "reading" ? "Lecture en cours…" : <><Icon name="plus" /> Choisir une image</>}
          </button>
          <p className="muted small" style={{ marginTop: 12 }}>Tous les types de paris sont repris. Tu vérifies tout avant la création.</p>
        </>
      )}
      {(state === "review" || state === "saving") && res && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>
            {res.bookmaker ? `Ticket ${res.bookmaker} · ` : ""}{res.selections.length} sélection{res.selections.length > 1 ? "s" : ""} lue{res.selections.length > 1 ? "s" : ""}
            {res.stake ? ` · mise ${fmtEuros(res.stake)}` : ""}. Vérifie puis confirme.
          </p>
          <ul className="imp-list">
            {res.selections.map((s, i) => (
              <li key={i} className="imp-row">
                <div className="imp-line">
                  <span className="grow">
                    <b>{s.event ? `${s.event.home_team} – ${s.event.away_team}` : `${s.home} – ${s.away}`}</b>
                    <small className="muted">
                      {s.market === "1x2" ? `Pronostic ${outcomeShort(s.pick as any)}` : s.label || MARKET_FR[s.market]} · {whenShort(s.kickoff)}
                    </small>
                    <small className="imp-tag">{auto(s) ? "Résultat automatique" : s.matched ? "Résultat à saisir à la main" : "Hors catalogue : résultat à saisir à la main"}</small>
                  </span>
                  {s.odds && <span className="imp-odds">{fmtOdds(s.odds)}</span>}
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small" style={{ marginBottom: 12 }}>Le ticket sera verrouillé : il est déjà joué chez le bookmaker. Les cotes sont celles du ticket.</p>
          <div className="row-btns">
            <button className="btn ghost" onClick={() => { setRes(null); setState("pick"); }} disabled={state === "saving"}>Autre image</button>
            <button className="btn primary" disabled={state === "saving"} onClick={create}>
              {state === "saving" ? "Création…" : "Confirmer"}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
