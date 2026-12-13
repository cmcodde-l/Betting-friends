import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { callFn, notify, supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import type { DraftSelection } from "../lib/types";
import { autoLabel, BOOKMAKERS, computedOdds, errorText, fmtEuros, fmtOdds, shrinkImage } from "../lib/format";
import SelectionEditor, { DecimalInput, newDraft } from "../components/SelectionEditor";
import { Switch, TopBar, useToast } from "../components/ui";
import { useGroup } from "./GroupLayout";

function useFootballEnabled() {
  const [on, setOn] = useState<boolean>(() => sessionStorage.getItem("app-pari:foot") !== "0");
  useEffect(() => {
    callFn<{ football_data: boolean }>("fixtures", { query: { q: "zzz-test" } })
      .then((r) => {
        setOn(r.football_data);
        sessionStorage.setItem("app-pari:foot", r.football_data ? "1" : "0");
      })
      .catch(() => {});
  }, []);
  return on;
}

export default function NewTicket() {
  const { group } = useGroup();
  const { session, profile } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { file?: File } };
  const toast = useToast();
  const football = useFootballEnabled();
  const [step, setStep] = useState<"choose" | "reading" | "form">("choose");
  const [error, setError] = useState<string | null>(null);
  const [bookmaker, setBookmaker] = useState<string>("Winamax");
  const [sels, setSels] = useState<DraftSelection[]>([newDraft()]);
  const [system, setSystem] = useState(false);
  const [oddsOverride, setOddsOverride] = useState<number | null>(null);
  const [stake, setStake] = useState<number | null>(null);
  const [showStake, setShowStake] = useState<boolean>(profile?.show_stakes ?? false);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const handled = useRef(false);

  useEffect(() => {
    if (profile) setShowStake(profile.show_stakes);
  }, [profile]);

  useEffect(() => {
    if (!handled.current && loc.state?.file) {
      handled.current = true;
      readCapture(loc.state.file);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function readCapture(file: File) {
    setStep("reading");
    setError(null);
    try {
      const img = await shrinkImage(file);
      const r = await callFn<any>("extract-ticket", { body: { image: img.base64, media_type: img.type } });
      if (r.bookmaker) setBookmaker(BOOKMAKERS.find((b) => b.toLowerCase() === String(r.bookmaker).toLowerCase()) ?? r.bookmaker);
      setSystem(r.kind === "systeme");
      setStake(r.stake ?? null);
      setOddsOverride(r.total_odds ?? null);
      const drafts: DraftSelection[] = (r.selections ?? []).map((s: any) => {
        const d: DraftSelection = {
          key: Math.random().toString(36).slice(2),
          sport: s.sport ?? "football",
          competition: s.competition ?? null,
          event_label: s.fixture ? `${s.fixture.home_name} - ${s.fixture.away_name}` : s.event_label ?? "",
          fixture: s.fixture ?? null,
          candidates: s.fixture ? [] : s.candidates ?? [],
          market: s.market ?? "other",
          pick: s.pick ?? null,
          line: s.line ?? null,
          label: s.label ?? "",
          labelTouched: true,
          odds: s.odds ?? null,
        };
        if (!d.label) {
          d.label = autoLabel(d);
          d.labelTouched = false;
        }
        return d;
      });
      setSels(drafts.length ? drafts : [newDraft()]);
      setStep("form");
      toast(`Ticket lu : ${drafts.length} sélection${drafts.length > 1 ? "s" : ""}. Vérifie avant de poster 👀`);
    } catch (e) {
      setError(errorText(e));
      setStep("form");
    }
  }

  const auto = computedOdds(sels);
  const total = oddsOverride ?? auto;
  const kind = system ? "systeme" : sels.length > 1 ? "combine" : "simple";

  async function publish() {
    setError(null);
    for (const [i, s] of sels.entries()) {
      if (!s.event_label.trim() && !s.fixture) return setError(`Sélection ${i + 1} : indique le match.`);
      if (!s.label.trim()) return setError(`Sélection ${i + 1} : décris le pari.`);
      if (s.market !== "other" && !s.pick) return setError(`Sélection ${i + 1} : choisis ton pronostic.`);
      if (s.market === "over_under" && s.line === null) return setError(`Sélection ${i + 1} : indique la ligne (ex. 2,5).`);
    }
    if (total !== null && total < 1) return setError("La cote totale doit être supérieure à 1.");
    setBusy(true);
    try {
      const { data: t, error } = await supabase
        .from("tickets")
        .insert({
          group_id: group.id,
          user_id: session!.user.id,
          bookmaker: bookmaker || null,
          kind,
          total_odds: total,
          stake_visible: showStake,
          comment: comment.trim() || null,
        })
        .select("id")
        .single();
      if (error) throw error;
      const rows = sels.map((s, i) => ({
        ticket_id: t.id,
        position: i,
        sport: s.sport,
        competition: s.competition ?? s.fixture?.league_name ?? null,
        event_label: (s.fixture ? `${s.fixture.home_name} - ${s.fixture.away_name}` : s.event_label).slice(0, 120),
        fixture_id: s.sport === "football" ? s.fixture?.id ?? null : null,
        kickoff: s.fixture?.kickoff ?? null,
        market: s.market,
        pick: s.market === "other" ? null : s.pick,
        line: s.market === "over_under" ? s.line : null,
        label: s.label.trim().slice(0, 120),
        odds: s.odds,
      }));
      const { error: e2 } = await supabase.from("selections").insert(rows);
      if (e2) {
        await supabase.from("tickets").delete().eq("id", t.id);
        throw e2;
      }
      if (stake !== null) await supabase.from("ticket_money").insert({ ticket_id: t.id, stake });
      notify("new_ticket", t.id);
      nav(`/g/${group.id}/t/${t.id}`, { replace: true });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TopBar title="Nouveau ticket" sub={group.name} back={`/g/${group.id}`} />
      <main className="content">
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) readCapture(f);
          }}
        />

        {step === "choose" && (
          <div className="stack">
            <button className="dropzone" onClick={() => fileInput.current?.click()}>
              <div className="big">📸</div>
              <b>Importer une capture</b>
              <span className="muted small">Fais une capture de ton ticket Winamax, Betclic… je remplis tout pour toi.</span>
            </button>
            <button className="btn ghost block" onClick={() => setStep("form")}>✍️ Saisir à la main</button>
            <p className="note">
              <b>Astuce Android :</b> une fois l'app installée, tu peux aussi « Partager » une capture directement vers App-pari.
            </p>
          </div>
        )}

        {step === "reading" && (
          <div className="empty">
            <div className="loading"><div className="spinner" /></div>
            <h3>Lecture du ticket…</h3>
            <p>Je repère les matchs, les cotes et la mise.</p>
          </div>
        )}

        {step === "form" && (
          <>
            {error && <div className="error">{error}</div>}
            <div className="row" style={{ marginBottom: 12 }}>
              <button className="btn small ghost" onClick={() => fileInput.current?.click()}>📸 Relire une capture</button>
            </div>

            <div className="field">
              <span>Bookmaker</span>
              <div className="chips">
                {BOOKMAKERS.map((b) => (
                  <button key={b} className={`chip ${bookmaker === b ? "on" : ""}`} onClick={() => setBookmaker(b)}>
                    {b}
                  </button>
                ))}
              </div>
            </div>

            {sels.map((s, i) => (
              <SelectionEditor
                key={s.key}
                index={i}
                value={s}
                footballData={football}
                onChange={(d) => setSels(sels.map((x) => (x.key === s.key ? d : x)))}
                onRemove={sels.length > 1 ? () => setSels(sels.filter((x) => x.key !== s.key)) : undefined}
              />
            ))}
            <button className="btn ghost block" onClick={() => setSels([...sels, newDraft()])}>+ Ajouter une sélection</button>

            <div className="card" style={{ marginTop: 16 }}>
              {sels.length > 2 && (
                <div className="toggle" style={{ borderTop: 0, paddingTop: 0 }}>
                  <span>Pari système <span className="muted small">(clôture à la main)</span></span>
                  <Switch on={system} onChange={setSystem} label="Pari système" />
                </div>
              )}
              <div className="row">
                <label className="field grow">
                  <span>Cote totale {auto !== null && oddsOverride === null ? "(calculée)" : ""}</span>
                  <DecimalInput value={total} onChange={setOddsOverride} placeholder={auto !== null ? fmtOdds(auto) : "3,50"} />
                </label>
                <label className="field grow">
                  <span>Mise (facultatif)</span>
                  <DecimalInput value={stake} onChange={setStake} placeholder="10 €" />
                </label>
              </div>
              {stake !== null && total !== null && (
                <p className="small muted" style={{ marginTop: -6 }}>Gain possible : <b style={{ color: "var(--lime)" }}>{fmtEuros(stake * total)}</b></p>
              )}
              <div className="toggle">
                <span>
                  Montrer ma mise au groupe
                  <br />
                  <span className="small muted">Sinon, seuls la cote et ton ROI sont visibles.</span>
                </span>
                <Switch on={showStake} onChange={setShowStake} label="Montrer ma mise" />
              </div>
              <label className="field" style={{ marginBottom: 0 }}>
                <span>Un mot pour tes potes ?</span>
                <textarea className="input" maxLength={280} placeholder="Celui-là il rentre, je le sens 🔥" value={comment} onChange={(e) => setComment(e.target.value)} />
              </label>
            </div>

            <button className="btn primary block" style={{ marginTop: 16 }} disabled={busy} onClick={publish}>
              {busy ? "Publication…" : "Poster le ticket"}
            </button>
          </>
        )}
      </main>
    </>
  );
}
