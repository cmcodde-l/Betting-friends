-- App-pari : schéma principal
-- Groupes d'amis, tickets de paris, sélections, chat par pari, tickets collectifs,
-- notifications push et cache des données foot (API-Football).

create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Profils
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 30),
  avatar_emoji text not null default '⚽' check (char_length(avatar_emoji) <= 8),
  show_stakes boolean not null default false,
  notif_level text not null default 'essentiel'
    check (notif_level in ('tout', 'essentiel', 'resultat', 'aucune')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Groupes
-- ---------------------------------------------------------------------------
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  invite_code text not null unique
    default upper(substr(md5(gen_random_uuid()::text), 1, 8)),
  created_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id);

-- ---------------------------------------------------------------------------
-- Cache des matchs (identifiants API-Football)
-- ---------------------------------------------------------------------------
create table public.fixtures (
  id bigint primary key,
  kickoff timestamptz not null,
  status text not null default 'NS',
  elapsed int,
  league_id int,
  league_name text,
  league_country text,
  league_logo text,
  home_id int,
  home_name text not null,
  home_logo text,
  away_id int,
  away_name text not null,
  away_logo text,
  home_goals int,
  away_goals int,
  ft_home int,          -- score à 90 minutes (référence des paris)
  ft_away int,
  events jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create index fixtures_kickoff_idx on public.fixtures (kickoff);

-- Jours déjà chargés depuis l'API (évite de re-télécharger la liste des matchs)
create table public.fixture_days (
  day date primary key,
  fetched_at timestamptz not null default now()
);

-- Analyses de match mises en cache
create table public.match_insights (
  fixture_id bigint primary key references public.fixtures (id) on delete cascade,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Tickets collectifs (phase de propositions et de votes)
-- ---------------------------------------------------------------------------
create table public.collective_tickets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  deadline timestamptz not null,
  mode text not null default 'vote' check (mode in ('vote', 'one_each')),
  max_selections int not null default 5 check (max_selections between 1 and 15),
  status text not null default 'open' check (status in ('open', 'locked')),
  master_ticket_id uuid,
  created_at timestamptz not null default now()
);
create index collective_group_idx on public.collective_tickets (group_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Tickets et sélections
-- ---------------------------------------------------------------------------
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  bookmaker text check (char_length(bookmaker) <= 30),
  kind text not null default 'simple' check (kind in ('simple', 'combine', 'systeme')),
  total_odds numeric(10, 2) check (total_odds is null or total_odds >= 1),
  stake_visible boolean not null default false,
  status text not null default 'pending'
    check (status in ('pending', 'won', 'lost', 'void', 'cashout')),
  comment text check (char_length(comment) <= 280),
  copied_from uuid references public.tickets (id) on delete set null,
  collective_id uuid references public.collective_tickets (id) on delete cascade,
  is_collective boolean not null default false,  -- ticket « maître » d'un collectif
  settled_at timestamptz,
  created_at timestamptz not null default now()
);
create index tickets_group_idx on public.tickets (group_id, created_at desc);
create index tickets_user_idx on public.tickets (user_id);
create index tickets_copied_idx on public.tickets (copied_from);
create unique index tickets_one_copy_per_user on public.tickets (copied_from, user_id)
  where copied_from is not null;

alter table public.collective_tickets
  add constraint collective_master_fk foreign key (master_ticket_id)
  references public.tickets (id) on delete set null;

-- Montants : table séparée pour pouvoir les cacher aux autres membres
create table public.ticket_money (
  ticket_id uuid primary key references public.tickets (id) on delete cascade,
  stake numeric(10, 2) check (stake is null or stake >= 0),
  payout numeric(12, 2),           -- ce qui a été réellement encaissé
  cashout_amount numeric(12, 2)
);

create table public.selections (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  position int not null default 0,
  sport text not null default 'football',
  competition text,
  event_label text not null check (char_length(event_label) <= 120),
  fixture_id bigint references public.fixtures (id),
  kickoff timestamptz,
  market text not null default 'other'
    check (market in ('1x2', 'double_chance', 'draw_no_bet', 'over_under', 'btts', 'correct_score', 'other')),
  pick text,
  line numeric(5, 2),
  label text not null check (char_length(label) <= 120),
  odds numeric(8, 2) check (odds is null or odds >= 1),
  status text not null default 'pending' check (status in ('pending', 'won', 'lost', 'void')),
  live_state text check (live_state in ('winning', 'losing')),
  settled_by text check (settled_by in ('auto', 'manual')),
  proposed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index selections_ticket_idx on public.selections (ticket_id);
create index selections_fixture_pending_idx on public.selections (fixture_id) where status = 'pending';

create table public.collective_proposals (
  id uuid primary key default gen_random_uuid(),
  collective_id uuid not null references public.collective_tickets (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  sport text not null default 'football',
  competition text,
  event_label text not null check (char_length(event_label) <= 120),
  fixture_id bigint references public.fixtures (id),
  kickoff timestamptz,
  market text not null default 'other'
    check (market in ('1x2', 'double_chance', 'draw_no_bet', 'over_under', 'btts', 'correct_score', 'other')),
  pick text,
  line numeric(5, 2),
  label text not null check (char_length(label) <= 120),
  odds numeric(8, 2) check (odds is null or odds >= 1),
  accepted boolean not null default false,
  created_at timestamptz not null default now()
);
create index proposals_collective_idx on public.collective_proposals (collective_id);

create table public.collective_votes (
  proposal_id uuid not null references public.collective_proposals (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (proposal_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Social : réactions, « je suis / contre », chat, sondages
-- ---------------------------------------------------------------------------
create table public.ticket_reactions (
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (char_length(emoji) <= 8),
  created_at timestamptz not null default now(),
  primary key (ticket_id, user_id, emoji)
);

create table public.ticket_follows (
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('follow', 'fade')),
  created_at timestamptz not null default now(),
  primary key (ticket_id, user_id)
);

create table public.messages (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  ticket_id uuid references public.tickets (id) on delete cascade,
  collective_id uuid references public.collective_tickets (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null, -- null = bot
  kind text not null default 'text' check (kind in ('text', 'event', 'poll')),
  body text not null check (char_length(body) between 1 and 1000),
  payload jsonb,
  dedupe_key text,
  created_at timestamptz not null default now(),
  check (num_nonnulls(ticket_id, collective_id) = 1)
);
create index messages_ticket_idx on public.messages (ticket_id, created_at);
create index messages_collective_idx on public.messages (collective_id, created_at);
create unique index messages_dedupe_idx
  on public.messages (coalesce(ticket_id, collective_id), dedupe_key)
  where dedupe_key is not null;

create table public.poll_votes (
  message_id bigint not null references public.messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  option int not null check (option between 0 and 5),
  primary key (message_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Notifications push
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_user_idx on public.push_subscriptions (user_id);

-- ---------------------------------------------------------------------------
-- Configuration serveur (jamais exposée via l'API)
-- ---------------------------------------------------------------------------
create table private.config (
  key text primary key,
  value text not null
);
insert into private.config (key, value)
values ('cron_secret', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));
