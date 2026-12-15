import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { callFn, notify, supabase } from "../lib/supabase";
import { errorText, fmtEuros, fmtOdds, outcomeShort, whenShort } from "../lib/format";
import { Icon, Sheet, useToast } from "./ui";

type Sel = {
  home: string; away: string; label: string; odds: number | null; pick: "1" | "X" | "2" | null;
  status: "ok" | "started" | "not_found" | "unsupported";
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

const WHY: Record<string, string> = {
  started: "Déjà commencé ou trop proche du coup d'envoi",
  not_found: "Match introuvable dans l'app",
  unsupported: "Pari pas repris (seul le résultat 1N2 l'est)",
};

export default function ImportTicket({ groupId, me, onClose }: { groupId: string; me: string; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const book = useAuth().profile?.bookmaker ?? "winamax_fr";
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"pick" | "reading" | "review" | "saving">("pick");
  const [res, setRes] = useState<Result | null>(null);
  const [on, setOn] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState<"open" | "closed">("open");

  async function onFile(f: File | undefined) {
    if (!f) return;
    setState("reading");
    try {
      const r = await callFn<Result>("import-ticket", { body: { image: await toJpeg(f), media_type: "image/jpeg" } });
      setRes(r);
      setOn(new Set(r.selections.flatMap((s, i) => (s.status === "ok" ? [i] : []))));
      setState("review");
    } catch (e) {
      toast(errorText(e));
      setState("pick");
    }
  }

  async function create() {
    if (!res || on.size === 0) return;
    setState("saving");
    const date = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" });
    const title = `${date.charAt(0).toUpperCase()}${date.slice(1)}`;
    const { data: t, error } = await supabase.from("shared_tickets").insert({ group_id: groupId, created_by: me, title, mode }).select("id").single();
    if (error) {
      toast(errorText(error));
      return setState("review");
    }
    const seen = new Set<string>();
    const rows = [...on].sort((a, b) => a - b).flatMap((i) => {
      const s = res.selections[i], e = s.event!;
      if (seen.has(e.id)) return [];
      seen.add(e.id);
      return [{ ticket_id: t.id, event_id: e.id, home: e.home_team, away: e.away_team, league: e.league, country: e.country, kickoff: e.commence_time, odds: e.odds, pick: s.pick, result: "pending", added_by: me }];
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
            Choisis la capture ou l'image du pari (Winamax, Betclic, Unibet…). Betsy lit les matchs et recrée le ticket ici, sans tout ressaisir.
          </p>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button className="btn primary block big" disabled={state === "reading"} onClick={() => input.current?.click()}>
            {state === "reading" ? "Lecture en cours…" : <><Icon name="plus" /> Choisir une image</>}
          </button>
          <p className="muted small" style={{ marginTop: 12 }}>Seuls les paris « résultat du match » (1N2) du football sont repris. Tu vérifies tout avant la création.</p>
        </>
      )}
      {(state === "review" || state === "saving") && res && (
        <>
          <p className="muted small" style={{ marginBottom: 10 }}>
            {res.bookmaker ? `Ticket ${res.bookmaker} · ` : ""}{res.selections.length} sélection{res.selections.length > 1 ? "s" : ""} lue{res.selections.length > 1 ? "s" : ""}
            {res.stake ? ` · mise ${fmtEuros(res.stake)}` : ""}. Vérifie avant de créer.
          </p>
          <ul className="imp-list">
            {res.selections.map((s, i) => {
              const ok = s.status === "ok";
              return (
                <li key={i} className={`imp-row${ok ? "" : " bad"}`}>
                  <label>
                    <input type="checkbox" checked={on.has(i)} disabled={!ok} onChange={(e) => setOn((cur) => { const n = new Set(cur); e.target.checked ? n.add(i) : n.delete(i); return n; })} />
                    <span className="grow">
                      <b>{s.event ? `${s.event.home_team} – ${s.event.away_team}` : `${s.home} – ${s.away}`}</b>
                      <small className="muted">
                        {ok && s.event ? `${whenShort(s.event.commence_time)} · ` : ""}
                        {ok ? `Pronostic ${outcomeShort(s.pick!)}` : WHY[s.status] ?? ""}
                        {!ok && s.label ? ` (${s.label})` : ""}
                      </small>
                    </span>
                    {ok && s.event?.odds && <span className="imp-odds">{fmtOdds(s.event.odds?.[book]?.[s.pick!] ?? Object.values<any>(s.event.odds)[0]?.[s.pick!])}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="filters imp-mode" role="tablist" aria-label="Type de ticket">
            <button role="tab" aria-selected={mode === "open"} className={mode === "open" ? "on" : ""} onClick={() => setMode("open")}>Participatif</button>
            <button role="tab" aria-selected={mode === "closed"} className={mode === "closed" ? "on" : ""} onClick={() => setMode("closed")}>Fermé</button>
          </div>
          <div className="row-btns">
            <button className="btn ghost" onClick={() => { setRes(null); setState("pick"); }} disabled={state === "saving"}>Autre image</button>
            <button className="btn primary" disabled={on.size === 0 || state === "saving"} onClick={create}>
              {state === "saving" ? "Création…" : `Créer (${on.size})`}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
