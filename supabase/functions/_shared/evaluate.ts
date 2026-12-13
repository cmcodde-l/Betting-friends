// Évalue une sélection à partir de l'état d'un match.
// Les paris foot se règlent sur le score à 90 minutes (hors prolongations).
import { FINAL_STATUSES, LIVE_STATUSES, VOID_STATUSES } from "./football.ts";

export type SelectionLike = {
  market: string;
  pick: string | null;
  line: number | string | null;
  status: string;
  live_state?: string | null;
};

export type FixtureLike = {
  status: string;
  home_goals: number | null;
  away_goals: number | null;
  ft_home: number | null;
  ft_away: number | null;
};

export type Evaluation = {
  status: "pending" | "won" | "lost" | "void";
  live_state: "winning" | "losing" | null;
  note?: string; // ex. « plus qu'un but »
};

function score(fx: FixtureLike, final: boolean): [number, number] | null {
  if (final && fx.ft_home !== null && fx.ft_away !== null) return [fx.ft_home, fx.ft_away];
  if (fx.home_goals === null || fx.away_goals === null) return null;
  return [fx.home_goals, fx.away_goals];
}

function result(h: number, a: number): "1" | "X" | "2" {
  return h > a ? "1" : h < a ? "2" : "X";
}

export function evaluate(sel: SelectionLike, fx: FixtureLike): Evaluation {
  const pending: Evaluation = { status: "pending", live_state: null };
  if (sel.status !== "pending") return { status: sel.status as Evaluation["status"], live_state: null };
  if (VOID_STATUSES.includes(fx.status)) return { status: "void", live_state: null, note: "match annulé" };

  const final = FINAL_STATUSES.includes(fx.status);
  const live = LIVE_STATUSES.includes(fx.status);
  if (!final && !live) return pending;

  const sc = score(fx, final);
  if (!sc) return pending;
  const [h, a] = sc;
  const res = result(h, a);
  const pick = (sel.pick ?? "").toUpperCase();
  const line = sel.line === null || sel.line === undefined ? null : Number(sel.line);
  const state = (ok: boolean): Evaluation =>
    final ? { status: ok ? "won" : "lost", live_state: null } : { status: "pending", live_state: ok ? "winning" : "losing" };

  switch (sel.market) {
    case "1x2":
      if (!["1", "X", "2"].includes(pick)) return pending;
      return state(res === pick);

    case "double_chance": {
      const ok = (pick === "1X" && res !== "2") || (pick === "X2" && res !== "1") || (pick === "12" && res !== "X");
      if (!["1X", "X2", "12"].includes(pick)) return pending;
      return state(ok);
    }

    case "draw_no_bet":
      if (!["1", "2"].includes(pick)) return pending;
      if (res === "X") return final ? { status: "void", live_state: null, note: "nul : remboursé" } : { status: "pending", live_state: null };
      return state(res === pick);

    case "over_under": {
      if (line === null || !["OVER", "UNDER"].includes(pick)) return pending;
      const total = h + a;
      const needed = Math.floor(line) + 1 - total; // buts manquants pour dépasser la ligne
      if (pick === "OVER") {
        if (total > line) return { status: "won", live_state: null };
        if (final) return { status: total === line ? "void" : "lost", live_state: null };
        return { status: "pending", live_state: "losing", note: needed === 1 ? "plus qu'un but" : `encore ${needed} buts` };
      }
      if (total > line) return { status: "lost", live_state: null };
      if (final) return { status: total === line ? "void" : "won", live_state: null };
      return {
        status: "pending",
        live_state: "winning",
        note: needed === 1 ? "plus aucun but autorisé" : `encore ${needed - 1} but${needed - 1 > 1 ? "s" : ""} de marge`,
      };
    }

    case "btts": {
      const both = h > 0 && a > 0;
      if (pick === "YES") {
        if (both) return { status: "won", live_state: null };
        if (final) return { status: "lost", live_state: null };
        return { status: "pending", live_state: "losing" };
      }
      if (pick === "NO") {
        if (both) return { status: "lost", live_state: null };
        if (final) return { status: "won", live_state: null };
        return { status: "pending", live_state: "winning" };
      }
      return pending;
    }

    case "correct_score": {
      const m = pick.match(/^(\d+)\s*[-:]\s*(\d+)$/);
      if (!m) return pending;
      const ok = Number(m[1]) === h && Number(m[2]) === a;
      if (!final && (h > Number(m[1]) || a > Number(m[2]))) return { status: "lost", live_state: null };
      return state(ok);
    }

    default:
      return pending; // marché non suivi automatiquement : clôture manuelle
  }
}

// Statut global d'un ticket à partir de ses sélections
export function ticketOutcome(
  kind: string,
  sels: { status: string; odds: number | string | null }[],
  totalOdds: number | string | null,
): { status: "pending" | "won" | "lost" | "void"; odds: number | null } {
  if (kind === "systeme") return { status: "pending", odds: null };
  if (sels.some((s) => s.status === "lost")) return { status: "lost", odds: null };
  if (sels.some((s) => s.status === "pending")) return { status: "pending", odds: null };
  const kept = sels.filter((s) => s.status === "won");
  if (kept.length === 0) return { status: "void", odds: 1 };
  const allOdds = kept.every((s) => s.odds !== null && Number(s.odds) >= 1);
  const voided = sels.some((s) => s.status === "void");
  let odds: number | null;
  if (allOdds && (voided || totalOdds === null)) odds = kept.reduce((p, s) => p * Number(s.odds), 1);
  else odds = totalOdds === null ? null : Number(totalOdds);
  return { status: "won", odds: odds === null ? null : Math.round(odds * 100) / 100 };
}
