import { useCallback, useEffect, useState } from "react";
import { callFn } from "../lib/supabase";
import type { DraftSelection, Fixture, Market, OddsByBook } from "../lib/types";
import { autoLabel, BOOKS, errorText, fmtOdds, timeAgo } from "../lib/format";
import { Loading } from "./ui";

type BookKey = (typeof BOOKS)[number]["key"];
type BookOdds = {
  h2h?: { home?: number; draw?: number; away?: number };
  totals?: { point: number; over?: number; under?: number }[];
  btts?: { yes?: number; no?: number };
  double_chance?: Record<string, number>;
};
type OddsEvent = {
  id: string;
  sport_key: string;
  league: string | null;
  commence_time: string;
  home_team: string;
  away_team: string;
  odds: Partial<Record<BookKey, BookOdds>>;
  odds_updated_at: string | null;
  extra_odds: Partial<Record<BookKey, BookOdds>> | null;
  fixture_id: number | null;
};

let leaguesCache: { key: string; label: string }[] | null = null;

function priceOf(o: BookOdds | undefined, market: Market, pick: string, line: number | null): number | undefined {
  if (!o) return undefined;
  switch (market) {
    case "1x2":
      return pick === "1" ? o.h2h?.home : pick === "X" ? o.h2h?.draw : o.h2h?.away;
    case "over_under": {
      const l = o.totals?.find((t) => t.point === line);
      return pick === "over" ? l?.over : l?.under;
    }
    case "btts":
      return pick === "yes" ? o.btts?.yes : o.btts?.no;
    case "double_chance":
      return o.double_chance?.[pick];
    default:
      return undefined;
  }
}

function OddButtons({ all, market, pick, line, onPick }: {
  all: Partial<Record<BookKey, BookOdds>>; market: Market; pick: string; line: number | null;
  onPick: (book: BookKey, price: number) => void;
}) {
  const prices = BOOKS.map((b) => ({ ...b, price: priceOf(all[b.key], market, pick, line) }));
  const best = Math.max(...prices.map((p) => p.price ?? 0));
  return (
    <div className="odd-pair">
      {prices.map((p) => (
        <button
          key={p.key}
          className={`oddbtn ${p.price && p.price === best && prices.filter((x) => x.price).length > 1 ? "best" : ""}`}
          disabled={!p.price}
          onClick={() => p.price && onPick(p.key, p.price)}
        >
          <small>{p.name}</small>
          <b>{p.price ? fmtOdds(p.price) : "–"}</b>
        </button>
      ))}
    </div>
  );
}

function EventMarkets({ ev, onPick }: { ev: OddsEvent; onPick: (d: DraftSelection) => void }) {
  const [extra, setExtra] = useState(ev.extra_odds);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ouvre la page du match chez les deux bookmakers (buts, les deux marquent, double chance)
  useEffect(() => {
    loadExtra();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev.id]);
  const all: Partial<Record<BookKey, BookOdds>> = {};
  for (const b of BOOKS) all[b.key] = { ...(ev.odds?.[b.key] ?? {}), ...(extra?.[b.key] ?? {}) };
  const lines = [...new Set(BOOKS.flatMap((b) => (all[b.key]?.totals ?? []).map((t) => t.point)))]
    .filter((p) => p >= 1.5 && p <= 3.5)
    .sort((a, b) => a - b);
  const hasExtra = BOOKS.some((b) => all[b.key]?.btts || all[b.key]?.double_chance);

  function choose(market: Market, pick: string, line: number | null, price: number) {
    const byBook: OddsByBook = {};
    for (const b of BOOKS) {
      const p = priceOf(all[b.key], market, pick, line);
      if (p) byBook[b.key] = p;
    }
    const fixture = ev.fixture_id
      ? ({ id: ev.fixture_id, kickoff: ev.commence_time, home_name: ev.home_team, away_name: ev.away_team, league_name: ev.league } as Fixture)
      : null;
    const d: DraftSelection = {
      key: Math.random().toString(36).slice(2),
      sport: "football",
      competition: ev.league,
      event_label: `${ev.home_team} - ${ev.away_team}`,
      fixture,
      kickoff: ev.commence_time,
      market,
      pick,
      line,
      label: "",
      odds: price,
      odds_by_book: byBook,
      odds_event_id: ev.id,
    };
    d.label = autoLabel(d);
    onPick(d);
  }

  async function loadExtra() {
    setLoading(true);
    setError(null);
    try {
      const r = await callFn<{ event: OddsEvent }>("odds", { query: { event: ev.id } });
      setExtra(r.event.extra_odds ?? {});
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }

  const row = (title: string, market: Market, pick: string, line: number | null = null) => (
    <div className="mk-row" key={`${market}-${pick}-${line}`}>
      <span>{title}</span>
      <OddButtons all={all} market={market} pick={pick} line={line} onPick={(_b, p) => choose(market, pick, line, p)} />
    </div>
  );

  return (
    <div className="markets">
      <div className="mk-title">Résultat</div>
      {row(ev.home_team, "1x2", "1")}
      {row("Match nul", "1x2", "X")}
      {row(ev.away_team, "1x2", "2")}
      {lines.length > 0 && <div className="mk-title">Nombre de buts</div>}
      {lines.flatMap((l) => [row(`Plus de ${String(l).replace(".", ",")}`, "over_under", "over", l), row(`Moins de ${String(l).replace(".", ",")}`, "over_under", "under", l)])}
      {hasExtra ? (
        <>
          <div className="mk-title">Les deux équipes marquent</div>
          {row("Oui", "btts", "yes")}
          {row("Non", "btts", "no")}
          <div className="mk-title">Double chance</div>
          {row(`${ev.home_team} ou nul`, "double_chance", "1X")}
          {row(`${ev.away_team} ou nul`, "double_chance", "X2")}
          {row("Pas de match nul", "double_chance", "12")}
        </>
      ) : loading ? (
        <p className="small muted center" style={{ margin: "12px 0 0" }}>Chargement des autres paris…</p>
      ) : null}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

export default function OddsPicker({ onPick }: { onPick: (d: DraftSelection) => void }) {
  const [leagues, setLeagues] = useState(leaguesCache ?? []);
  const [league, setLeague] = useState(() => {
    const saved = sessionStorage.getItem("app-pari:league");
    return saved && !saved.startsWith("soccer_") ? saved : "fr_ligue1";
  });
  const [events, setEvents] = useState<OddsEvent[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (leaguesCache) return;
    callFn<{ odds_data: boolean; leagues: { key: string; label: string }[] }>("odds", { query: { action: "leagues" } })
      .then((r) => {
        setEnabled(r.odds_data);
        leaguesCache = r.leagues;
        setLeagues(r.leagues);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const load = useCallback(async (key: string, refresh = false) => {
    setEvents(null);
    setError(null);
    try {
      const r = await callFn<{ odds_data: boolean; events: OddsEvent[]; errors?: string[] }>("odds", {
        query: { league: key, refresh: refresh ? 1 : undefined },
      });
      setEnabled(r.odds_data);
      setEvents(r.events ?? []);
      setWarnings(r.errors ?? []);
    } catch (e) {
      setError(errorText(e));
      setEvents([]);
    }
  }, []);

  useEffect(() => {
    sessionStorage.setItem("app-pari:league", league);
    load(league);
  }, [league, load]);

  if (!enabled) {
    return <p className="note">Les cotes Winamax / Betclic sont momentanément indisponibles. Utilise la saisie libre.</p>;
  }

  const updated = events?.map((e) => e.odds_updated_at).filter(Boolean).sort().pop() ?? null;
  const shownLeagues = leagues.length ? leagues : [{ key: league, label: "Ligue 1" }];
  const byDay = new Map<string, OddsEvent[]>();
  for (const e of events ?? []) {
    const day = new Date(e.commence_time).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }

  return (
    <div>
      <div className="chips" style={{ marginBottom: 10 }}>
        {shownLeagues.map((l) => (
          <button key={l.key} className={`chip ${league === l.key ? "on" : ""}`} onClick={() => { setOpen(null); setLeague(l.key); }}>
            {l.label}
          </button>
        ))}
      </div>
      <div className="row small muted" style={{ marginBottom: 8 }}>
        <span className="grow">
          Cotes Winamax et Betclic{updated ? ` · mises à jour ${timeAgo(updated)}` : ""}
          {warnings.length ? ` · ${warnings.join(", ")}` : ""}
        </span>
        <button className="btn small ghost" onClick={() => load(league, true)}>↻</button>
      </div>
      {error && <div className="error">{error}</div>}
      {events === null ? (
        <Loading />
      ) : events.length === 0 ? (
        <p className="muted center">Pas de match à venir dans ce championnat (trêve ?).</p>
      ) : (
        [...byDay.entries()].map(([day, list]) => (
          <div key={day}>
            <div className="league-title">{day}</div>
            {list.map((ev) => {
              const isOpen = open === ev.id;
              const time = new Date(ev.commence_time).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
              return (
                <div key={ev.id} className={`event-card ${isOpen ? "open" : ""}`}>
                  <button className="event-head" onClick={() => setOpen(isOpen ? null : ev.id)}>
                    <span className="time">{time}</span>
                    <span className="teams">
                      <b>{ev.home_team}</b>
                      <b>{ev.away_team}</b>
                    </span>
                    <span className="mini-odds">
                      {BOOKS.map((b) => {
                        const h = ev.odds?.[b.key]?.h2h;
                        return (
                          <span key={b.key} className="mini-row">
                            <i>{b.short}</i>
                            {fmtOdds(h?.home)} · {fmtOdds(h?.draw)} · {fmtOdds(h?.away)}
                          </span>
                        );
                      })}
                    </span>
                  </button>
                  {isOpen && <EventMarkets ev={ev} onPick={onPick} />}
                </div>
              );
            })}
          </div>
        ))
      )}
      <p className="tiny faint" style={{ marginTop: 8 }}>Les cotes bougent : vérifie-les chez ton bookmaker avant de jouer.</p>
    </div>
  );
}
