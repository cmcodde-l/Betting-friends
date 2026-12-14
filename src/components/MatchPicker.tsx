import { useEffect, useMemo, useState } from "react";
import { loadMatches } from "../lib/data";
import { bookName, dayChip, errorText, fmtOdds, OUTCOMES, outcomeShort, plain, timeOf, whenShort } from "../lib/format";
import type { Book, MatchEvent, Outcome } from "../lib/types";
import { BookBadge, Icon, Loading, Sheet } from "./ui";
import { MatchInfo } from "./MatchInfo";

// Les grands championnats passent en premier dans la liste du jour
const TOP = ["ligue 1", "premier league", "laliga", "liga", "serie a", "bundesliga", "ligue des champions", "champions league", "ligue europa", "europa league", "conference", "ligue 2", "coupe de france"];
const rank = (league: string) => {
  const l = plain(league);
  const i = TOP.findIndex((t) => l.startsWith(t) || l.includes(` ${t}`));
  return i === -1 ? TOP.length : i;
};

export function MatchPicker({ book, chosen, replacing, onPick, onClose }: {
  book: Book;
  chosen: Map<string, Outcome>; // matchs déjà dans le ticket → choix actuel
  replacing?: string | null; // libellé du match remplacé
  onPick: (m: MatchEvent, o: Outcome) => Promise<boolean>;
  onClose: () => void;
}) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => dayChip(i)), []);
  const [day, setDay] = useState(days[0].key);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [list, setList] = useState<MatchEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [analyse, setAnalyse] = useState<MatchEvent | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let alive = true;
    setList(null);
    setError(null);
    loadMatches(book, debounced.trim().length >= 2 ? { query: debounced } : { day })
      .then((l) => alive && setList(l))
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [book, day, debounced]);

  const searching = debounced.trim().length >= 2;
  const groups = useMemo(() => {
    const map = new Map<string, { league: string; country: string; items: MatchEvent[] }>();
    for (const m of list ?? []) {
      const k = `${m.country ?? ""}|${m.league ?? ""}`;
      if (!map.has(k)) map.set(k, { league: m.league || "Autres matchs", country: m.country ?? "", items: [] });
      map.get(k)!.items.push(m);
    }
    const arr = [...map.values()];
    if (!searching) arr.sort((a, b) => rank(a.league) - rank(b.league));
    return arr;
  }, [list, searching]);

  async function pick(m: MatchEvent, o: Outcome) {
    setPending(`${m.id}:${o}`);
    const done = await onPick(m, o);
    setPending(null);
    if (done && replacing) onClose();
  }

  return (
    <>
    <Sheet title={replacing ? `Remplacer ${replacing}` : "Ajouter des matchs"} onClose={onClose} tall>
      <div className="picker">
        <div className="picker-tools">
          <label className="search">
            <Icon name="search" size={18} />
            <input
              type="search"
              placeholder="Équipe, championnat ou pays"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
              aria-label="Rechercher un match"
            />
          </label>
          {!searching && (
            <div className="day-chips" role="tablist" aria-label="Jour">
              {days.map((d) => (
                <button key={d.key} role="tab" aria-selected={day === d.key} className={day === d.key ? "on" : ""} onClick={() => setDay(d.key)}>
                  {d.label}
                </button>
              ))}
            </div>
          )}
          <p className="picker-hint">
            <BookBadge book={book} size={16} /> Cotes {bookName(book)}. Touche 1, N ou 2 pour {replacing ? "remplacer" : "ajouter"} le match, ou le match pour l'analyser.
          </p>
        </div>

        <div className="picker-list">
          {error ? (
            <p className="error">{error}</p>
          ) : list === null ? (
            <Loading inline />
          ) : list.length === 0 ? (
            <div className="empty small">
              <p>{searching ? `Aucun match à venir pour « ${debounced} » chez ${bookName(book)}.` : `Pas de match ce jour-là chez ${bookName(book)}.`}</p>
            </div>
          ) : (
            groups.map((g) => (
              <section key={`${g.country}|${g.league}`} className="league">
                <h3 className="league-head">
                  <span>{g.league}</span>
                  {g.country && <small>{g.country}</small>}
                </h3>
                {g.items.map((m) => {
                  const current = chosen.get(m.id);
                  return (
                    <div key={m.id} className={`match-row ${current ? "in-ticket" : ""}`}>
                      <button className="mr-info" onClick={() => setAnalyse(m)} aria-label={`Analyser ${m.home_team} – ${m.away_team}`}>
                        <span className="mr-time">{searching ? whenShort(m.commence_time) : timeOf(m.commence_time)}</span>
                        <span className="mr-teams">
                          <span>{m.home_team}</span>
                          <span>{m.away_team}</span>
                        </span>
                        <span className="mr-analyse" aria-hidden="true"><Icon name="spark" size={14} /></span>
                      </button>
                      <div className="odds3">
                        {OUTCOMES.map((o) => (
                          <button
                            key={o}
                            className={`odd ${current === o ? "on" : ""} ${pending === `${m.id}:${o}` ? "busy" : ""}`}
                            onClick={() => pick(m, o)}
                            disabled={!!pending}
                            aria-label={`${o === "1" ? m.home_team : o === "2" ? m.away_team : "Match nul"}, cote ${fmtOdds(m.odds[book]?.[o])}`}
                          >
                            <small>{outcomeShort(o)}</small>
                            <b>{fmtOdds(m.odds[book]?.[o])}</b>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </section>
            ))
          )}
        </div>
        {!replacing && (
          <div className="picker-foot">
            <button className="btn primary block" onClick={onClose}>
              {chosen.size ? `Terminé (${chosen.size} match${chosen.size > 1 ? "s" : ""})` : "Fermer"}
            </button>
          </div>
        )}
      </div>
    </Sheet>
    {analyse && (
      <MatchInfo
        match={{ event_id: analyse.id, home: analyse.home_team, away: analyse.away_team, league: analyse.league, country: analyse.country, kickoff: analyse.commence_time }}
        current={chosen.get(analyse.id) ?? null}
        event={analyse}
        book={book}
        onPick={(o) => pick(analyse, o)}
        onClose={() => setAnalyse(null)}
      />
    )}
    </>
  );
}
