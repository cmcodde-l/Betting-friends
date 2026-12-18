import { useCallback, useState } from "react";

// Modèle de pronostic affiché : l'analyse IA de Betsy ou le modèle Elo (en test).
export type Engine = "betsy" | "elo";
const KEY = "app-pari:engine";
export const ENGINES: { value: Engine; label: string; table: "model_predictions" | "elo_predictions"; hint: string }[] = [
  { value: "betsy", label: "Betsy IA", table: "model_predictions", hint: "Analyse de l'IA, mélangée aux cotes des bookmakers." },
  { value: "elo", label: "Elo", table: "elo_predictions", hint: "Notes de force apprises sur 2 400 matchs depuis août (16 championnats), avec classement, forme et avantage du terrain." },
];

export function readEngine(): Engine {
  try { return localStorage.getItem(KEY) === "elo" ? "elo" : "betsy"; } catch { return "betsy"; }
}
export function useEngine(): [Engine, (e: Engine) => void] {
  const [engine, set] = useState<Engine>(readEngine);
  const change = useCallback((e: Engine) => {
    try { localStorage.setItem(KEY, e); } catch { /* stockage indisponible */ }
    set(e);
  }, []);
  return [engine, change];
}
export const tableOf = (e: Engine) => ENGINES.find((x) => x.value === e)!.table;
