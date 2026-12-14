import type { Book, OddsByBook, Outcome, TicketPick } from "./types";

export const BOOKS: { key: Book; name: string; short: string; color: string }[] = [
  { key: "winamax_fr", name: "Winamax", short: "W", color: "#e6252e" },
  { key: "betclic_fr", name: "Betclic", short: "B", color: "#d7141a" },
  { key: "unibet_fr", name: "Unibet", short: "U", color: "#147b45" },
];
export const bookName = (b: Book) => BOOKS.find((x) => x.key === b)?.name ?? b;

export const fmtOdds = (o: number | null | undefined) => (o ? o.toFixed(2).replace(".", ",") : "–");

export const fmtEuros = (n: number | null | undefined, decimals?: number) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const d = decimals ?? (Math.abs(n) >= 1000 || Number.isInteger(n) ? 0 : 2);
  return n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }) + " €";
};

const PARIS = "Europe/Paris";
const dayOf = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: PARIS });

export function dayOffset(iso: string): number {
  const a = Date.parse(dayOf(new Date(iso)));
  const b = Date.parse(dayOf(new Date()));
  return Math.round((a - b) / 86400000);
}

export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("fr-FR", { timeZone: PARIS, hour: "2-digit", minute: "2-digit" });

// "Auj. 21:00", "Dem. 18:30", "sam. 20 déc. 15:00"
export function whenShort(iso: string): string {
  const off = dayOffset(iso);
  const t = timeOf(iso);
  if (off === 0) return `Auj. ${t}`;
  if (off === 1) return `Dem. ${t}`;
  const d = new Date(iso).toLocaleDateString("fr-FR", { timeZone: PARIS, weekday: "short", day: "numeric", month: off > 6 ? "short" : undefined });
  return `${d} ${t}`;
}

export function dayChip(off: number): { key: string; label: string } {
  const d = new Date(Date.now() + off * 86400000);
  const key = dayOf(d);
  if (off === 0) return { key, label: "Aujourd'hui" };
  if (off === 1) return { key, label: "Demain" };
  return { key, label: d.toLocaleDateString("fr-FR", { timeZone: PARIS, weekday: "short", day: "numeric" }) };
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("fr-FR", { timeZone: PARIS, day: "numeric", month: "short" });
}

export const started = (iso: string) => Date.parse(iso) <= Date.now();

export const pickLabel = (p: { pick: Outcome; home: string; away: string }) =>
  p.pick === "1" ? p.home : p.pick === "2" ? p.away : "Match nul";

export const OUTCOMES: Outcome[] = ["1", "X", "2"];
export const outcomeShort = (o: Outcome) => (o === "X" ? "N" : o);

export const oddOf = (odds: OddsByBook | null | undefined, book: Book, o: Outcome): number | null =>
  odds?.[book]?.[o] ?? null;

// Résumé d'un ticket pour un bookmaker donné
export function ticketSummary(picks: TicketPick[], book: Book) {
  let total = 1;
  let missing = 0;
  for (const p of picks) {
    if (p.result === "void") continue;
    const o = oddOf(p.odds, book, p.pick);
    if (o) total *= o;
    else missing++;
  }
  const lost = picks.some((p) => p.result === "lost");
  const decided = picks.length > 0 && picks.every((p) => p.result !== "pending");
  const status: "empty" | "open" | "won" | "lost" =
    picks.length === 0 ? "empty" : lost ? "lost" : decided && picks.some((p) => p.result === "won") ? "won" : "open";
  return { total: picks.length && !missing ? Math.round(total * 100) / 100 : null, missing, status };
}

export const plain = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export const EMOJIS = ["⚽", "🔥", "🦁", "🐐", "🎯", "🍀", "🧠", "🦊", "🐺", "🚀", "👑", "🎰", "🥶", "😎", "🤠", "🐈‍⬛"];
export const REACTIONS = ["❤️", "🔥", "😂", "😬"];

export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as any).message) : String(e);
  if (/Invalid login credentials/i.test(m)) return "E-mail ou mot de passe incorrect";
  if (/duplicate key|already exists/i.test(m)) return "Ce match est déjà dans le ticket";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Pas de connexion : réessaie dans un instant";
  return m;
}
