import { useEffect, useState } from "react";
import type { DraftSelection, Fixture, Market } from "../lib/types";
import { autoLabel, fmtKickoff, MARKET_LABEL, teamsOf } from "../lib/format";
import FixturePicker from "./FixturePicker";

export function DecimalInput({ value, onChange, placeholder, className = "input" }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string; className?: string }) {
  const [raw, setRaw] = useState(value === null ? "" : String(value).replace(".", ","));
  useEffect(() => {
    const parsed = parseFloat(raw.replace(",", "."));
    if ((Number.isFinite(parsed) ? parsed : null) !== value) setRaw(value === null ? "" : String(value).replace(".", ","));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      className={className}
      inputMode="decimal"
      placeholder={placeholder}
      value={raw}
      onChange={(e) => {
        const v = e.target.value.replace(/[^0-9.,]/g, "");
        setRaw(v);
        const n = parseFloat(v.replace(",", "."));
        onChange(Number.isFinite(n) ? n : null);
      }}
    />
  );
}

export function newDraft(): DraftSelection {
  return {
    key: Math.random().toString(36).slice(2),
    sport: "football",
    competition: null,
    event_label: "",
    fixture: null,
    market: "1x2",
    pick: null,
    line: null,
    label: "",
    odds: null,
  };
}

const PICKS: Record<Market, (h: string, a: string) => { v: string; t: string; s?: string }[]> = {
  "1x2": (h, a) => [{ v: "1", t: "1", s: h }, { v: "X", t: "N", s: "Nul" }, { v: "2", t: "2", s: a }],
  double_chance: (h, a) => [{ v: "1X", t: "1N", s: `${h} ou nul` }, { v: "X2", t: "N2", s: `${a} ou nul` }, { v: "12", t: "12", s: "Pas de nul" }],
  draw_no_bet: (h, a) => [{ v: "1", t: "1", s: h }, { v: "2", t: "2", s: a }],
  over_under: () => [{ v: "over", t: "Plus de" }, { v: "under", t: "Moins de" }],
  btts: () => [{ v: "yes", t: "Oui" }, { v: "no", t: "Non" }],
  correct_score: () => [],
  other: () => [],
};

export default function SelectionEditor({
  value: d, onChange, onRemove, index, footballData,
}: { value: DraftSelection; onChange: (d: DraftSelection) => void; onRemove?: () => void; index: number; footballData: boolean }) {
  const [picker, setPicker] = useState(false);
  const [h, a] = teamsOf(d);

  function update(patch: Partial<DraftSelection>) {
    const next = { ...d, ...patch };
    if (!next.labelTouched || patch.market !== undefined) {
      const auto = autoLabel(next);
      if (auto) {
        next.label = auto;
        next.labelTouched = false;
      }
    }
    onChange(next);
  }

  function pickFixture(f: Fixture) {
    setPicker(false);
    update({ fixture: f, event_label: `${f.home_name} - ${f.away_name}`, competition: f.league_name, sport: "football" });
  }

  const [sh, sa] = (d.market === "correct_score" && d.pick?.includes("-") ? d.pick.split("-") : ["", ""]) as [string, string];
  const tracked = d.sport === "football" && d.market !== "other" && !!d.fixture;

  return (
    <div className="editor">
      <div className="editor-head">
        <b>Sélection {index + 1}</b>
        {onRemove && <button className="btn small ghost" onClick={onRemove}>Retirer</button>}
      </div>

      {footballData && d.sport === "football" && (
        <button className={`match-link ${d.fixture ? "ok" : ""}`} onClick={() => setPicker(true)}>
          <span>{d.fixture ? "✅" : "🔗"}</span>
          <span className="grow">
            {d.fixture ? (
              <>
                <b>{d.fixture.home_name} - {d.fixture.away_name}</b>
                <span className="small muted"> · {fmtKickoff(d.fixture.kickoff)}</span>
              </>
            ) : (
              <>Associer au match <span className="muted small">(suivi en direct et règlement auto)</span></>
            )}
          </span>
          <span className="muted">›</span>
        </button>
      )}

      {!d.fixture && d.candidates && d.candidates.length > 0 && (
        <div className="stack" style={{ gap: 6, marginBottom: 10 }}>
          <span className="small muted">C'est l'un de ces matchs ?</span>
          {d.candidates.map((c) => (
            <button key={c.id} className="chip" style={{ textAlign: "left" }} onClick={() => pickFixture(c)}>
              {c.home_name} - {c.away_name} · {fmtKickoff(c.kickoff)}
            </button>
          ))}
        </div>
      )}

      {!d.fixture && (
        <div className="row" style={{ marginBottom: 12 }}>
          <label className="field grow" style={{ margin: 0 }}>
            <span>Match / événement</span>
            <input className="input" placeholder="Lens - Lille" value={d.event_label} maxLength={120} onChange={(e) => update({ event_label: e.target.value })} />
          </label>
          <label className="field" style={{ margin: 0, width: 118 }}>
            <span>Sport</span>
            <select className="input" value={d.sport} onChange={(e) => update({ sport: e.target.value })}>
              <option value="football">Foot</option>
              <option value="tennis">Tennis</option>
              <option value="basketball">Basket</option>
              <option value="rugby">Rugby</option>
              <option value="autre">Autre</option>
            </select>
          </label>
        </div>
      )}

      <label className="field">
        <span>Type de pari</span>
        <select className="input" value={d.market} onChange={(e) => update({ market: e.target.value as Market, pick: null, line: e.target.value === "over_under" ? d.line ?? 2.5 : null })}>
          {(Object.keys(MARKET_LABEL) as Market[]).map((m) => (
            <option key={m} value={m}>{MARKET_LABEL[m]}</option>
          ))}
        </select>
      </label>

      {PICKS[d.market](h, a).length > 0 && (
        <div className="seg" style={{ marginBottom: 12 }}>
          {PICKS[d.market](h, a).map((p) => (
            <button key={p.v} className={d.pick === p.v ? "on" : ""} onClick={() => update({ pick: p.v })}>
              {p.t}
              {p.s && <small>{p.s}</small>}
            </button>
          ))}
        </div>
      )}

      {d.market === "over_under" && (
        <label className="field">
          <span>Nombre de buts (ligne)</span>
          <DecimalInput value={d.line} onChange={(v) => update({ line: v })} placeholder="2,5" />
        </label>
      )}

      {d.market === "correct_score" && (
        <div className="row" style={{ marginBottom: 12 }}>
          <input className="input" inputMode="numeric" placeholder={h} value={sh} onChange={(e) => update({ pick: `${e.target.value.replace(/\D/g, "")}-${sa}` })} />
          <b>-</b>
          <input className="input" inputMode="numeric" placeholder={a} value={sa} onChange={(e) => update({ pick: `${sh}-${e.target.value.replace(/\D/g, "")}` })} />
        </div>
      )}

      <div className="row">
        <label className="field grow">
          <span>Pari (tel que tes potes le liront)</span>
          <input className="input" value={d.label} maxLength={120} placeholder="Mbappé buteur" onChange={(e) => onChange({ ...d, label: e.target.value, labelTouched: true })} />
        </label>
        <label className="field" style={{ width: 92 }}>
          <span>Cote</span>
          <DecimalInput value={d.odds} onChange={(v) => onChange({ ...d, odds: v })} placeholder="1,85" />
        </label>
      </div>

      <p className="tiny faint" style={{ margin: 0 }}>
        {tracked
          ? "Suivi automatique : notifications en direct et règlement à la fin du match."
          : d.market === "other" || d.sport !== "football"
            ? "Ce pari se clôture à la main (✓ / ✕ sur la page du ticket)."
            : "Associe le match pour le suivi en direct, sinon clôture à la main."}
      </p>

      {picker && <FixturePicker onPick={pickFixture} onClose={() => setPicker(false)} initialQuery={d.event_label.split(/\s+-\s+/)[0] ?? ""} />}
    </div>
  );
}
