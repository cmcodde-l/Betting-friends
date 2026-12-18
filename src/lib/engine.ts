import { useCallback, useState } from "react";

// Modèle de pronostic affiché : l'analyse IA de Betsy ou le modèle Elo (en test).
export type Engine = "betsy" | "elo" | "poisson" | "value";
const KEY = "app-pari:engine";
export const ENGINES: { value: Engine; label: string; table: "model_predictions" | "elo_predictions" | "poisson_predictions" | "value_predictions"; hint: string }[] = [
  { value: "betsy", label: "Betsy IA", table: "model_predictions", hint: "Analyse de l'IA seule, indépendante des cotes des bookmakers (qui ne servent qu'à comparer)." },
  { value: "elo", label: "Elo", table: "elo_predictions", hint: "En test. Notes de force apprises sur 2 400 matchs depuis août (16 championnats), avec classement, forme et avantage du terrain." },
  { value: "poisson", label: "Buts", table: "poisson_predictions", hint: "En test. Modèle de buts (Poisson) : force d'attaque et de défense de chaque équipe, apprises sur 2 400 matchs. Donne aussi les buts attendus, +2,5 buts et les deux équipes marquent." },
  { value: "value", label: "Valeur", table: "value_predictions", hint: "En test. Basé sur Elo : ne liste que les matchs où la cote te paraît anormalement haute (écart de 20 % et plus avec la probabilité Elo). Non démontré sur l'historique." },
];

export function readEngine(): Engine {
  try { const v = localStorage.getItem(KEY); return v === "elo" || v === "poisson" || v === "value" ? v : "betsy"; } catch { return "betsy"; }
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
