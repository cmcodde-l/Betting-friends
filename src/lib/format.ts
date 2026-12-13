import type { DraftSelection, Fixture, Market, Selection, Ticket } from "./types";

export const fmtOdds = (o: number | string | null | undefined) =>
  o === null || o === undefined || o === "" ? "–" : Number(o).toFixed(2).replace(".", ",");

export const fmtEuros = (n: number | string | null | undefined, signed = false) => {
  if (n === null || n === undefined || n === "") return "–";
  const v = Number(n);
  const s = Math.abs(v).toFixed(2).replace(".", ",").replace(/,00$/, "");
  return `${signed ? (v > 0 ? "+" : v < 0 ? "−" : "") : v < 0 ? "−" : ""}${s} €`;
};

export const fmtPct = (n: number | null | undefined, signed = false) =>
  n === null || n === undefined ? "–" : `${signed && n > 0 ? "+" : ""}${Math.round(n * 100)} %`;

const TZ = "Europe/Paris";

export function fmtKickoff(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const day = d.toLocaleDateString("en-CA", { timeZone: TZ });
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: TZ });
  const time = d.toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  if (day === today) return `Aujourd'hui ${time}`;
  if (day === tomorrow) return `Demain ${time}`;
  return d.toLocaleDateString("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }) + ` ${time}`;
}

export function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `il y a ${Math.floor(s / 86400)} j`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export function countdown(iso: string): string {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s <= 0) return "terminé";
  if (s < 3600) return `${Math.ceil(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)}`;
  return `${Math.floor(s / 86400)} j ${Math.floor((s % 86400) / 3600)} h`;
}

export function dayKey(offset: number): string {
  return new Date(Date.now() + offset * 86400000).toLocaleDateString("en-CA", { timeZone: TZ });
}

export function dayLabel(offset: number): string {
  if (offset === 0) return "Aujourd'hui";
  if (offset === 1) return "Demain";
  return new Date(Date.now() + offset * 86400000).toLocaleDateString("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric" });
}

export const LIVE = ["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"];
export const FINAL = ["FT", "AET", "PEN"];

export function liveText(f: Fixture | null | undefined): string | null {
  if (!f) return null;
  const sc = `${f.home_goals ?? 0}-${f.away_goals ?? 0}`;
  if (f.status === "HT") return `MT ${sc}`;
  if (LIVE.includes(f.status)) return `${f.elapsed ?? ""}' ${sc}`;
  if (FINAL.includes(f.status)) return `Fin ${sc}`;
  if (["PST"].includes(f.status)) return "Reporté";
  if (["CANC", "ABD"].includes(f.status)) return "Annulé";
  return null;
}

export const isLive = (f?: Fixture | null) => !!f && LIVE.includes(f.status);

export const STATUS_LABEL: Record<Ticket["status"], string> = {
  pending: "En cours",
  won: "Gagné",
  lost: "Perdu",
  void: "Remboursé",
  cashout: "Cash out",
};

export const MARKET_LABEL: Record<Market, string> = {
  "1x2": "Résultat",
  double_chance: "Double chance",
  draw_no_bet: "Remboursé si nul",
  over_under: "Plus / moins de buts",
  btts: "Les deux marquent",
  correct_score: "Score exact",
  other: "Autre (buteur, handicap…)",
};

export const BOOKMAKERS = ["Winamax", "Betclic", "Unibet", "PMU", "Parions Sport", "ZEbet", "Bwin", "Autre"];

export function teamsOf(d: { fixture?: Fixture | null; event_label: string }): [string, string] {
  if (d.fixture) return [d.fixture.home_name, d.fixture.away_name];
  const parts = d.event_label.split(/\s+(?:-|–|vs\.?)\s+/i);
  return parts.length === 2 ? [parts[0], parts[1]] : ["Domicile", "Extérieur"];
}

const lineTxt = (l: number | null) => (l === null || l === undefined ? "?" : String(l).replace(".", ","));

export function autoLabel(d: Pick<DraftSelection, "market" | "pick" | "line" | "event_label" | "fixture">): string {
  const [h, a] = teamsOf(d);
  switch (d.market) {
    case "1x2":
      return d.pick === "1" ? `${h} gagne` : d.pick === "2" ? `${a} gagne` : d.pick === "X" ? "Match nul" : "";
    case "double_chance":
      return d.pick === "1X" ? `${h} ou nul` : d.pick === "X2" ? `${a} ou nul` : d.pick === "12" ? `${h} ou ${a}` : "";
    case "draw_no_bet":
      return d.pick === "1" ? `${h} (remboursé si nul)` : d.pick === "2" ? `${a} (remboursé si nul)` : "";
    case "over_under":
      return d.pick === "over" ? `Plus de ${lineTxt(d.line)} buts` : d.pick === "under" ? `Moins de ${lineTxt(d.line)} buts` : "";
    case "btts":
      return d.pick === "yes" ? "Les deux équipes marquent" : d.pick === "no" ? "Une équipe ne marque pas" : "";
    case "correct_score":
      return d.pick ? `Score exact ${d.pick}` : "";
    default:
      return "";
  }
}

export function computedOdds(sels: { odds: number | null; status?: string }[]): number | null {
  if (sels.length === 0 || sels.some((s) => !s.odds)) return null;
  return Math.round(sels.reduce((p, s) => p * Number(s.odds), 1) * 100) / 100;
}

// État affiché d'une sélection
export function selState(s: Selection): { icon: string; cls: string; text: string } {
  if (s.status === "won") return { icon: "✓", cls: "won", text: "Validé" };
  if (s.status === "lost") return { icon: "✕", cls: "lost", text: "Perdu" };
  if (s.status === "void") return { icon: "↺", cls: "void", text: "Remboursé" };
  if (s.live_state === "winning") return { icon: "●", cls: "winning", text: "En bonne voie" };
  if (s.live_state === "losing") return { icon: "●", cls: "losing", text: "Mal parti" };
  return { icon: "", cls: "pending", text: "En attente" };
}

// Statut d'un ticket d'après ses sélections (même règle que le serveur)
export function ticketOutcome(kind: string, sels: { status: string; odds: number | null }[]): "pending" | "won" | "lost" | "void" {
  if (kind === "systeme") return "pending";
  if (sels.some((s) => s.status === "lost")) return "lost";
  if (sels.some((s) => s.status === "pending")) return "pending";
  return sels.some((s) => s.status === "won") ? "won" : "void";
}

export function lostByOne(t: Ticket): boolean {
  const sels = t.selections ?? [];
  return t.status === "lost" && sels.length >= 2 && sels.filter((s) => s.status === "lost").length === 1;
}

export function kindLabel(t: Pick<Ticket, "kind" | "selections">): string {
  const n = t.selections?.length ?? 0;
  if (t.kind === "combine") return `Combiné ×${n}`;
  if (t.kind === "systeme") return "Système";
  return "Simple";
}

// Réduit une capture avant envoi (max 1600 px, JPEG)
export async function shrinkImage(file: File): Promise<{ base64: string; type: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Image illisible"));
      i.src = url;
    });
    const max = 1600;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { base64: dataUrl.split(",")[1], type: "image/jpeg" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const BOOKS = [
  { key: "winamax_fr", name: "Winamax", short: "W" },
  { key: "betclic_fr", name: "Betclic", short: "B" },
] as const;

// Cote totale d'un combiné chez chaque bookmaker (si toutes les sélections ont une cote chez lui)
export function totalsByBook(sels: { odds_by_book?: Partial<Record<string, number>> | null; status?: string }[]): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = {};
  if (sels.length === 0) return out;
  for (const b of BOOKS) {
    const prices = sels.filter((s) => s.status !== "void").map((s) => s.odds_by_book?.[b.key]);
    if (prices.length && prices.every((p) => typeof p === "number" && p >= 1)) {
      out[b.key] = Math.round(prices.reduce((acc: number, p) => acc * (p as number), 1) * 100) / 100;
    }
  }
  return out;
}

export const EMOJIS = ["⚽", "🔥", "🦁", "🐐", "🎯", "🍀", "🧠", "🦊", "🐺", "🚀", "👑", "🎰", "🥶", "😎", "🤠", "🐈‍⬛"];
export const REACTIONS = ["🔥", "😂", "😬", "💀"];

export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as any).message) : String(e);
  if (/Invalid login credentials/i.test(m)) return "E-mail ou mot de passe incorrect";
  if (/duplicate key/i.test(m)) return "Déjà fait !";
  return m;
}
