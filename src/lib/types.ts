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
};

export type Group = { id: string; name: string; invite_code: string; created_by: string; created_at: string };

export type Member = Pick<Profile, "id" | "display_name" | "avatar_emoji"> & { role: string };

// Match du catalogue (tous les matchs de foot des trois bookmakers)
export type MatchEvent = {
  id: string;
  league: string | null;
  country: string | null;
  commence_time: string;
  home_team: string;
  away_team: string;
  odds: OddsByBook;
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
  added_by: string | null;
  created_at: string;
};

export type Stake = { ticket_id: string; user_id: string; stake: number };
export type Reaction = { ticket_id: string; user_id: string; emoji: string };

export type SharedTicket = {
  id: string;
  group_id: string;
  created_by: string;
  title: string;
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
};
