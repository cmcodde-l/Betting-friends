export type Profile = {
  id: string;
  display_name: string;
  avatar_emoji: string;
  show_stakes: boolean;
  notif_level: "tout" | "essentiel" | "resultat" | "aucune";
};

export type Group = { id: string; name: string; invite_code: string; created_by: string; created_at: string };

export type Fixture = {
  id: number;
  kickoff: string;
  status: string;
  elapsed: number | null;
  league_id: number | null;
  league_name: string | null;
  league_country: string | null;
  league_logo: string | null;
  home_id: number | null;
  home_name: string;
  home_logo: string | null;
  away_id: number | null;
  away_name: string;
  away_logo: string | null;
  home_goals: number | null;
  away_goals: number | null;
  ft_home: number | null;
  ft_away: number | null;
  events?: any[];
};

export type Market = "1x2" | "double_chance" | "draw_no_bet" | "over_under" | "btts" | "correct_score" | "other";

export type Selection = {
  id: string;
  ticket_id: string;
  position: number;
  sport: string;
  competition: string | null;
  event_label: string;
  fixture_id: number | null;
  kickoff: string | null;
  market: Market;
  pick: string | null;
  line: number | null;
  label: string;
  odds: number | null;
  status: "pending" | "won" | "lost" | "void";
  live_state: "winning" | "losing" | null;
  settled_by: string | null;
  proposed_by: string | null;
  odds_by_book?: OddsByBook | null;
  fixture?: Fixture | null;
};

// Cotes d'une sélection chez chaque bookmaker : { winamax_fr: 1.95, betclic_fr: 1.92 }
export type OddsByBook = Partial<Record<"winamax_fr" | "betclic_fr", number>>;

export type Ticket = {
  id: string;
  group_id: string;
  user_id: string;
  bookmaker: string | null;
  kind: "simple" | "combine" | "systeme";
  total_odds: number | null;
  stake_visible: boolean;
  status: "pending" | "won" | "lost" | "void" | "cashout";
  comment: string | null;
  copied_from: string | null;
  collective_id: string | null;
  is_collective: boolean;
  settled_at: string | null;
  created_at: string;
  author?: Pick<Profile, "id" | "display_name" | "avatar_emoji"> | null;
  selections?: Selection[];
  ticket_money?: { stake: number | null; payout: number | null; cashout_amount: number | null } | null;
  ticket_reactions?: { user_id: string; emoji: string }[];
  ticket_follows?: { user_id: string; kind: "follow" | "fade" }[];
  messages?: { count: number }[];
  copies?: { id: string; user_id: string; status: string }[];
};

export type Message = {
  id: number;
  group_id: string;
  ticket_id: string | null;
  collective_id: string | null;
  user_id: string | null;
  kind: "text" | "event" | "poll";
  body: string;
  payload: any;
  created_at: string;
};

export type Collective = {
  id: string;
  group_id: string;
  created_by: string;
  title: string;
  deadline: string;
  mode: "vote" | "one_each";
  max_selections: number;
  status: "open" | "locked";
  master_ticket_id: string | null;
  created_at: string;
};

export type Proposal = Omit<Selection, "ticket_id" | "position" | "status" | "live_state" | "settled_by" | "proposed_by"> & {
  collective_id: string;
  user_id: string;
  accepted: boolean;
  created_at: string;
  odds_event_id?: string | null;
};

export type DraftSelection = {
  key: string;
  sport: string;
  competition: string | null;
  event_label: string;
  fixture: Fixture | null;
  candidates?: Fixture[];
  market: Market;
  pick: string | null;
  line: number | null;
  label: string;
  labelTouched?: boolean;
  odds: number | null;
  kickoff?: string | null;
  odds_by_book?: OddsByBook | null;
  odds_event_id?: string | null;
};
