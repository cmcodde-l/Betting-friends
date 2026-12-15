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
  // Espace fine insécable remplacée par une espace insécable classique (présente dans la police)
  return n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/\u202f/g, "\u00a0") + "\u00a0€";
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

// Pari importé dont le match est introuvable et sans résultat : on ne sait rien de son déroulement
export const untracked = (p: { event_id: string; status?: string | null; result: string }) =>
  p.event_id.startsWith("import:") && p.status !== "live" && p.status !== "ended" && p.result === "pending";

// Pari « résultat du match » (1N2) ? Les autres paris (importés) gardent leur libellé et leur cote.
export const isOneX2 = (p: { market?: string | null }) => !p.market || p.market === "1x2";

export const pickLabel = (p: { pick: Outcome; home: string; away: string; market?: string | null; label?: string | null; custom_odds?: number | null }) =>
  !isOneX2(p) || (p.custom_odds != null && p.label) ? p.label || "Pari" : p.pick === "1" ? p.home : p.pick === "2" ? p.away : "Match nul";

// Cote du pari : celle lue sur le ticket importé, sinon celle du bookmaker choisi
export const pickOdd = (p: TicketPick, book: Book): number | null =>
  p.custom_odds ?? (isOneX2(p) ? oddOf(p.odds, book, p.pick) : null);

// Score « 2:1 » ou « 2-1 » → [domicile, extérieur]
export function parseScore(s: string | null | undefined): [number, number] | null {
  const m = /(\d+)\D+(\d+)/.exec(s ?? "");
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// Le choix tient-il au score actuel ? (null hors match en cours ou sans score)
export function pickOutlook(p: { status: string; score: string | null; pick: Outcome; result: string; market?: string | null }): "ok" | "ko" | null {
  if (!isOneX2(p)) return null;
  if (p.status !== "live" || p.result !== "pending") return null;
  const sc = parseScore(p.score);
  if (!sc) return null;
  const now: Outcome = sc[0] > sc[1] ? "1" : sc[0] < sc[1] ? "2" : "X";
  return now === p.pick ? "ok" : "ko";
}

export const OUTCOMES: Outcome[] = ["1", "X", "2"];
export const outcomeShort = (o: Outcome) => (o === "X" ? "N" : o);

export const oddOf = (odds: OddsByBook | null | undefined, book: Book, o: Outcome): number | null =>
  odds?.[book]?.[o] ?? null;

export const LOCK_MINUTES = 5;

// Le ticket se verrouille 5 min avant le premier coup d'envoi
export function lockAt(picks: { kickoff: string }[]): number | null {
  if (picks.length === 0) return null;
  return Math.min(...picks.map((p) => Date.parse(p.kickoff))) - LOCK_MINUTES * 60000;
}
export const isLocked = (picks: { kickoff: string }[], now = Date.now()) => {
  const at = lockAt(picks);
  return at !== null && now >= at;
};

export type TicketStatus = "empty" | "open" | "locked" | "won" | "lost";
export const STATUS_LABEL: Record<TicketStatus, string> = { empty: "Vide", open: "À venir", locked: "En cours", won: "Gagné", lost: "Perdu" };

// Cote totale (pour un bookmaker) et état du ticket
export function totalOdds(picks: TicketPick[], book: Book): { total: number | null; missing: number } {
  let total = 1;
  let missing = 0;
  for (const p of picks) {
    if (p.result === "void") continue;
    const o = pickOdd(p, book);
    if (o) total *= o;
    else missing++;
  }
  return { total: picks.length && !missing ? Math.round(total * 100) / 100 : null, missing };
}

export function ticketSummary(picks: TicketPick[], book: Book, now = Date.now(), imported = false) {
  const { total, missing } = totalOdds(picks, book);
  const lost = picks.some((p) => p.result === "lost");
  const decided = picks.length > 0 && picks.every((p) => p.result !== "pending");
  const status: TicketStatus =
    picks.length === 0 ? "empty"
    : lost ? "lost"
    : decided && picks.some((p) => p.result === "won") ? "won"
    : imported || isLocked(picks, now) ? "locked"
    : "open";
  return { total, missing, status, lockAt: lockAt(picks) };
}

// Probabilités « sans marge » à partir des cotes (moyenne des bookmakers disponibles)
export function probabilities(odds: OddsByBook | null | undefined): Record<Outcome, number> | null {
  const books = Object.values(odds ?? {}).filter((h) => h && h["1"] && h.X && h["2"]);
  if (!books.length) return null;
  const avg = (o: Outcome) => books.reduce((s, h) => s + 1 / h![o], 0) / books.length;
  const raw = { "1": avg("1"), X: avg("X"), "2": avg("2") };
  const sum = raw["1"] + raw.X + raw["2"];
  return { "1": raw["1"] / sum, X: raw.X / sum, "2": raw["2"] / sum };
}

export function bestOdds(odds: OddsByBook | null | undefined): Record<Outcome, { book: Book; odd: number } | null> {
  const out: Record<Outcome, { book: Book; odd: number } | null> = { "1": null, X: null, "2": null };
  for (const b of BOOKS) {
    for (const o of OUTCOMES) {
      const v = odds?.[b.key]?.[o];
      if (v && (!out[o] || v > out[o]!.odd)) out[o] = { book: b.key, odd: v };
    }
  }
  return out;
}

// Forme sur les derniers matchs (W/D/L de Winamax) → V/N/D
export function formStats(form: string | null | undefined) {
  const f = (form ?? "").toUpperCase();
  const w = [...f].filter((c) => c === "W").length;
  const d = [...f].filter((c) => c === "D").length;
  const l = [...f].filter((c) => c === "L").length;
  return { chips: [...f].map((c) => (c === "W" ? "V" : c === "D" ? "N" : "D")), w, d, l, n: f.length, points: w * 3 + d };
}

export const plain = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Pictos de pseudo, par famille, et couleurs de fond
export const EMOJI_GROUPS: { name: string; items: string[] }[] = [
  { name: "Foot", items: ["⚽", "🥅", "🏟️", "🏆", "🥇", "🧤", "👟", "📣", "🚩", "🟨", "🟥", "🎽"] },
  { name: "Animaux", items: ["🦁", "🐐", "🦊", "🐺", "🐯", "🐻", "🦅", "🦈", "🐲", "🦄", "🐗", "🐈‍⬛", "🐙", "🦉", "🐸", "🐼"] },
  { name: "Visages", items: ["😎", "🤠", "🥶", "🤓", "😈", "🤑", "🥸", "😴", "🤡", "👻", "🤖", "👽"] },
  { name: "Chance", items: ["🍀", "🎯", "🎰", "🎲", "🃏", "💎", "🪙", "💸", "🔮", "🧿", "🎩", "🧠"] },
  { name: "Fun", items: ["🔥", "🚀", "👑", "⚡", "🌶️", "🍕", "🍺", "☕", "🌈", "🌙", "🏴‍☠️", "🥷"] },
];
export const EMOJIS = EMOJI_GROUPS.flatMap((g) => g.items);
export const AVATAR_COLORS = ["#cfea4c", "#ffd9a8", "#ffc2c7", "#c9e7ff", "#d9ccff", "#bfeede", "#f6e58d", "#13233a"];
export const REACTIONS = ["❤️", "🔥", "😂", "😬"];

export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as any).message) : String(e);
  if (/Invalid login credentials/i.test(m)) return "E-mail ou mot de passe incorrect";
  if (/profiles_pseudo_unique/i.test(m)) return "Ce pseudo est déjà pris : choisis-en un autre";
  if (/duplicate key|already exists/i.test(m)) return "Ce match est déjà dans le ticket";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Pas de connexion : réessaie dans un instant";
  return m;
}
