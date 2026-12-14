-- App-pari, version simplifiée : tickets collectifs 1N2 partagés dans le groupe,
-- mise personnelle de chacun, réactions, chat, et choix du bookmaker par personne.
-- Cotes : tous les matchs de foot de Winamax, Betclic et Unibet (lus sur leurs pages).

-- ---------------------------------------------------------------------------
-- Préférences de chacun
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists bookmaker text not null default 'winamax_fr'
    check (bookmaker in ('winamax_fr', 'betclic_fr', 'unibet_fr')),
  add column if not exists default_stake numeric(10, 2) not null default 10
    check (default_stake >= 0 and default_stake <= 100000);

-- ---------------------------------------------------------------------------
-- Catalogue des matchs (une ligne par match, la cote 1N2 de chaque bookmaker)
--   odds     = {"winamax_fr": {"1": 2.2, "X": 3.4, "2": 3.05}, ...}
--   books_at = {"winamax_fr": "<date de lecture>", ...}
-- ---------------------------------------------------------------------------
-- (les anciennes lignes au format précédent sont remplacées au fil des lectures)
alter table public.odds_events
  add column if not exists unibet_id text,
  add column if not exists sr_id text,
  add column if not exists country text,
  add column if not exists books_at jsonb not null default '{}'::jsonb,
  add column if not exists search text not null default '';
create index if not exists odds_events_time_idx on public.odds_events (commence_time);
create index if not exists odds_events_unibet_idx on public.odds_events (unibet_id);
create index if not exists odds_events_sr_idx on public.odds_events (sr_id);

-- Pages à lire chez les bookmakers (réservé au serveur : RLS sans politique)
create table public.odds_sources (
  key text primary key,
  book text not null check (book in ('winamax_fr', 'betclic_fr', 'unibet_fr')),
  kind text not null check (kind in ('all', 'index', 'list')),
  url text not null,
  label text,
  country text,
  active boolean not null default true,
  next_at timestamptz not null default now(),
  last_ok timestamptz,
  last_count int,
  last_error text,
  fails int not null default 0,
  seen_at timestamptz not null default now()
);
alter table public.odds_sources enable row level security;
insert into public.odds_sources (key, book, kind, url, label) values
  ('winamax:all', 'winamax_fr', 'all', 'https://www.winamax.fr/paris-sportifs/sports/1', 'Winamax – tout le foot'),
  ('betclic:index', 'betclic_fr', 'index', 'https://www.betclic.fr/football-s1', 'Betclic – compétitions'),
  ('unibet:index', 'unibet_fr', 'index', 'https://www.unibet.fr/paris-football', 'Unibet – compétitions');

-- Réserve les prochaines pages à lire (plusieurs appels simultanés ne lisent pas la même)
create or replace function public.claim_odds_sources(p_limit int)
returns setof public.odds_sources
language sql security definer set search_path = ''
as $$
  update public.odds_sources s
     set next_at = now() + interval '10 minutes'
   where s.key in (
     select key from public.odds_sources
      where active and next_at <= now()
      order by (kind = 'list'), next_at
      limit p_limit
      for update skip locked)
  returning s.*;
$$;
revoke execute on function public.claim_odds_sources(int) from public, anon, authenticated;
grant execute on function public.claim_odds_sources(int) to service_role;

-- ---------------------------------------------------------------------------
-- Tickets collectifs
-- ---------------------------------------------------------------------------
create table public.shared_tickets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade deferrable initially deferred,
  created_by uuid not null references public.profiles (id) on delete cascade deferrable initially deferred,
  title text not null check (char_length(title) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index shared_tickets_group_idx on public.shared_tickets (group_id, updated_at desc);

-- Une sélection = un match + un choix 1, N ou 2. Les cotes des trois bookmakers sont
-- recopiées et tenues à jour jusqu'au coup d'envoi.
create table public.shared_picks (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.shared_tickets (id) on delete cascade deferrable initially deferred,
  event_id text not null,
  home text not null check (char_length(home) <= 80),
  away text not null check (char_length(away) <= 80),
  league text,
  country text,
  kickoff timestamptz not null,
  pick text not null check (pick in ('1', 'X', '2')),
  odds jsonb not null default '{}'::jsonb,
  result text not null default 'pending' check (result in ('pending', 'won', 'lost', 'void')),
  added_by uuid references public.profiles (id) on delete set null deferrable initially deferred,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ticket_id, event_id)
);
create index shared_picks_event_idx on public.shared_picks (event_id) where result = 'pending';

-- Mise personnelle de chacun sur un ticket (pour calculer son gain)
create table public.shared_stakes (
  ticket_id uuid not null references public.shared_tickets (id) on delete cascade deferrable initially deferred,
  user_id uuid not null references public.profiles (id) on delete cascade deferrable initially deferred,
  stake numeric(10, 2) not null check (stake >= 0 and stake <= 100000),
  updated_at timestamptz not null default now(),
  primary key (ticket_id, user_id)
);

create table public.shared_reactions (
  ticket_id uuid not null references public.shared_tickets (id) on delete cascade deferrable initially deferred,
  user_id uuid not null references public.profiles (id) on delete cascade deferrable initially deferred,
  emoji text not null check (emoji in ('❤️', '🔥', '😂', '😬')),
  created_at timestamptz not null default now(),
  primary key (ticket_id, user_id, emoji)
);

-- Chat du ticket
alter table public.messages
  add column if not exists shared_ticket_id uuid references public.shared_tickets (id) on delete cascade deferrable initially deferred;
create index if not exists messages_shared_idx on public.messages (shared_ticket_id, created_at);

create or replace function public.shared_group(tid uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$ select group_id from public.shared_tickets where id = tid $$;

create or replace function public.set_message_group()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.shared_ticket_id is not null then
    new.group_id := (select group_id from public.shared_tickets where id = new.shared_ticket_id);
  elsif new.ticket_id is not null then
    new.group_id := (select group_id from public.tickets where id = new.ticket_id);
  else
    new.group_id := (select group_id from public.collective_tickets where id = new.collective_id);
  end if;
  if new.group_id is null then
    raise exception 'Fil de discussion introuvable';
  end if;
  return new;
end;
$$;

-- Le ticket remonte en tête de liste dès qu'une sélection change
create or replace function public.touch_shared_ticket()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.shared_tickets set updated_at = now()
   where id = coalesce(new.ticket_id, old.ticket_id);
  return coalesce(new, old);
end;
$$;
create trigger shared_picks_touch
  after insert or delete or update of pick, event_id, result on public.shared_picks
  for each row execute function public.touch_shared_ticket();

-- Cotes des sélections tenues à jour jusqu'au coup d'envoi (appelée par la synchro)
create or replace function public.refresh_pick_odds()
returns int
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  update public.shared_picks p
     set odds = e.odds, kickoff = e.commence_time
    from public.odds_events e
   where p.event_id = e.id
     and p.result = 'pending'
     and p.kickoff > now()
     and (p.odds is distinct from e.odds or p.kickoff is distinct from e.commence_time);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.refresh_pick_odds() from public, anon, authenticated;
grant execute on function public.refresh_pick_odds() to service_role;
revoke execute on function public.shared_group(uuid) from public, anon;
grant execute on function public.shared_group(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Droits (RLS) : tout se passe entre membres du groupe
-- ---------------------------------------------------------------------------
alter table public.shared_tickets enable row level security;
alter table public.shared_picks enable row level security;
alter table public.shared_stakes enable row level security;
alter table public.shared_reactions enable row level security;

create policy "tickets visibles par le groupe" on public.shared_tickets
  for select to authenticated using (public.is_member(group_id));
create policy "je crée un ticket dans mon groupe" on public.shared_tickets
  for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_member(group_id));
create policy "le groupe renomme le ticket" on public.shared_tickets
  for update to authenticated using (public.is_member(group_id)) with check (public.is_member(group_id));
create policy "l'auteur ou un admin supprime le ticket" on public.shared_tickets
  for delete to authenticated using (
    created_by = (select auth.uid())
    or exists (select 1 from public.group_members m
                where m.group_id = shared_tickets.group_id and m.user_id = (select auth.uid()) and m.role = 'admin'));

create policy "sélections visibles par le groupe" on public.shared_picks
  for select to authenticated using (public.is_member(public.shared_group(ticket_id)));
create policy "le groupe ajoute des sélections" on public.shared_picks
  for insert to authenticated
  with check (added_by = (select auth.uid()) and public.is_member(public.shared_group(ticket_id)));
create policy "le groupe modifie les sélections" on public.shared_picks
  for update to authenticated
  using (public.is_member(public.shared_group(ticket_id)))
  with check (public.is_member(public.shared_group(ticket_id)));
create policy "le groupe retire des sélections" on public.shared_picks
  for delete to authenticated using (public.is_member(public.shared_group(ticket_id)));

create policy "mises visibles par le groupe" on public.shared_stakes
  for select to authenticated using (public.is_member(public.shared_group(ticket_id)));
create policy "je fixe ma mise" on public.shared_stakes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member(public.shared_group(ticket_id)));
create policy "je change ma mise" on public.shared_stakes
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "je retire ma mise" on public.shared_stakes
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "réactions visibles par le groupe" on public.shared_reactions
  for select to authenticated using (public.is_member(public.shared_group(ticket_id)));
create policy "je réagis" on public.shared_reactions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member(public.shared_group(ticket_id)));
create policy "je retire ma réaction" on public.shared_reactions
  for delete to authenticated using (user_id = (select auth.uid()));

-- Temps réel
alter table public.shared_picks replica identity full;
alter table public.shared_stakes replica identity full;
alter table public.shared_reactions replica identity full;
alter publication supabase_realtime add table
  public.shared_tickets, public.shared_picks, public.shared_stakes, public.shared_reactions;

-- ---------------------------------------------------------------------------
-- Tâches planifiées : lecture des cotes toutes les minutes (quelques pages à chaque fois).
-- L'ancien suivi en direct (API-Football, non configuré) est arrêté.
-- ---------------------------------------------------------------------------
select cron.unschedule('app-pari-live-sync')
 where exists (select 1 from cron.job where jobname = 'app-pari-live-sync');
select cron.schedule(
  'app-pari-odds-sync',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://xbegpsnpmfpralvphopk.supabase.co/functions/v1/odds-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.config where key = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);
