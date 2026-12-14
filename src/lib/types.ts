export type Book = "winamax_fr" | "betclic_fr" | "unibet_fr";
export type Outcome = "1" | "X" | "2";
export type H2H = Record<Outcome, number>;
export type OddsByBook = Partial<Record<Book, H2H>>;

export type Profile = {
  id: string;
  display_name: string;
  avatar_emoji: string;
  notif_level: "tout" | "essentiel" | "resultat" | "aucune";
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
  detail: { pick?: Outcome; from_pick?: Outcome; from_label?: string; result?: string; score?: string | null };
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
  pick: Outcome;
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
};
