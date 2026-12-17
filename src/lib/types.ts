export type Book = "winamax_fr" | "betclic_fr" | "unibet_fr";
export type Outcome = "1" | "X" | "2";
export type H2H = Record<Outcome, number>;
export type OddsByBook = Partial<Record<Book, H2H>>;

export type Profile = {
  id: string;
  display_name: string;
  avatar_emoji: string;
  notif_level: "tout" | "essentiel" | "resultat" | "aucune";
  notif_off: string[];
  bookmaker: Book;
  default_stake: number;
  avatar_color: string | null;
};

export type Group = { id: string; name: string; invite_code: string; created_by: string; created_at: string };

export type Member = Pick<Profile, "id" | "display_name" | "avatar_emoji" | "avatar_color" | "bookmaker"> & { role: string };

// Match du catalogue (tous les matchs de foot des trois bookmakers)
export type MatchEvent = {
  id: string;
  league: string | null;
  country: string | null;
  commence_time: string;
  home_team: string;
  away_team: string;
  odds: OddsByBook;
  home_form?: string | null;
  away_form?: string | null;
  home_rank?: number | null;
  away_rank?: number | null;
  status?: "prematch" | "live" | "ended";
  score?: string | null;
  minute?: number | null;
};

export type Vote = { pick_id: string; user_id: string; vote: 1 | -1 };

export type Activity = {
  id: number;
  ticket_id: string;
  pick_id: string | null;
  actor: string | null;
  kind: "add" | "change" | "replace" | "remove" | "result";
  label: string;
  detail: { bet?: string | null; pick?: Outcome; from_pick?: Outcome; from_label?: string; result?: string; score?: string | null };
  created_at: string;
};

export type TicketPick = {
  id: string;
  ticket_id: string;
  event_id: string;
  home: string;
  away: string;
  league: string | null;
  country: string | null;
  kickoff: string;
  pick: Outcome; // pour un pari hors 1N2 : code du pari (over, yes, 1X…), voir market
  market?: string; // 1x2 par défaut
  label?: string | null; // libellé lu sur le ticket importé (« Plus de 2,5 buts »)
  line?: number | null;
  custom_odds?: number | null; // cote lue sur le ticket importé
  odds: OddsByBook;
  result: "pending" | "won" | "lost" | "void";
  status: "prematch" | "live" | "ended";
  score: string | null;
  minute: number | null;
  added_by: string | null;
  created_at: string;
  shared_pick_votes?: Vote[];
};

export type Stake = { ticket_id: string; user_id: string; stake: number; played: boolean | null };
export type Reaction = { ticket_id: string; user_id: string; emoji: string };

export type SharedTicket = {
  id: string;
  group_id: string;
  created_by: string;
  title: string;
  mode: "open" | "closed";
  imported?: boolean;
  created_at: string;
  updated_at: string;
  shared_picks: TicketPick[];
  shared_stakes: Stake[];
  shared_reactions: Reaction[];
  messages: { count: number }[];
};

export type Message = {
  id: number;
  group_id: string;
  shared_ticket_id: string | null;
  user_id: string | null;
  kind: "text" | "event" | "poll";
  body: string;
  created_at: string;
  edited_at?: string | null;
};

export type Fixture = { id: string; commence_time: string; home_team: string; away_team: string; league: string | null };
export type Result = { id: string; kickoff: string; home_team: string; away_team: string; ft_home: number; ft_away: number; league: string | null };

// Fiche rédigée par Claude (sans les cotes)
export type Brief = {
  home: string;
  away: string;
  match: string;
  pick: Outcome;
  confidence: "faible" | "moyenne" | "forte";
  reasons: string[];
  caution: string;
  goals?: string;
  context?: MatchContext | null; // stats, face-à-face, absents (données de la source, pas de l'IA)
  context_note?: string;
};

export type TeamStats = {
  form: string | null; played: number | null; wins: number | null; draws: number | null; losses: number | null;
  gf: number | null; ga: number | null; venue: "home" | "away"; venue_played: number | null;
  venue_gf: number | null; venue_ga: number | null; clean_sheets_pct: number | null; failed_to_score_pct: number | null; formation: string | null;
};
export type Absence = {
  name: string; position: string | null; status: "Blessé" | "Suspendu" | "Incertain"; reason: string | null;
  role: "titulaire" | "rotation" | "peu utilisé" | null; starts: number | null; apps: number | null;
};
export type HeadToHead = { n: number; home_wins: number; draws: number; away_wins: number; avg_goals: number | null; last: { date: string; home: string; away: string; score: string }[] };
export type MatchContext = {
  fixture_id: number; source: string; at: string; home: TeamStats | null; away: TeamStats | null; h2h: HeadToHead | null;
  absences: { home: Absence[]; away: Absence[] } | null;
};

// Pronostic de Betsy (Gemini) enregistré avant le match, puis réglé
export type Prono = {
  event_id: string; league: string | null; country: string | null; kickoff: string; home: string; away: string;
  p1: number; px: number; p2: number; pick: Outcome; confidence: "faible" | "moyenne" | "forte" | null;
  analysis: { summary?: string; reasons?: string[]; caution?: string };
  market: { p1: number; px: number; p2: number; book: string; odds: Record<string, number> } | null; market_pick: Outcome | null;
  outcome: Outcome | null; ft_home: number | null; ft_away: number | null; correct: boolean | null;
  market_correct: boolean | null; lesson: string | null; settled_at: string | null;
  g1?: number | null; gx?: number | null; g2?: number | null; calib?: { w?: number; league?: unknown } | null;
};
export type ModelStats = {
  pending: number; settled: number; accuracy: number | null; market_accuracy: number | null; market_n: number;
  brier: number | null; brier_g?: number | null; market_brier: number | null; avg_conf: number | null;
  by_confidence: { key: string; n: number; acc: number }[];
  by_pick: { key: Outcome; n: number; acc: number; actual: number }[];
  by_league: { key: string; n: number; acc: number; market: number | null }[];
  calibration: { bucket: number; n: number; predicted: number; actual: number }[];
  draws: { predicted: number; actual: number };
};
