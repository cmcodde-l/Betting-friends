-- Cotes Winamax / Betclic (The Odds API) pour choisir les sélections des tickets collectifs

-- Matchs à venir et leurs cotes, en cache
create table public.odds_events (
  id text primary key,                 -- identifiant de l'événement chez The Odds API
  sport_key text not null,             -- ex. soccer_france_ligue_one
  league text,
  commence_time timestamptz not null,
  home_team text not null,
  away_team text not null,
  odds jsonb not null default '{}'::jsonb,      -- { winamax_fr: { h2h: {...}, totals: [...] }, betclic_fr: {...} }
  odds_updated_at timestamptz,
  extra_odds jsonb,                              -- les deux marquent, double chance (chargés à la demande)
  extra_updated_at timestamptz,
  fixture_id bigint references public.fixtures (id) on delete set null deferrable initially deferred,
  updated_at timestamptz not null default now()
);
create index odds_events_league_idx on public.odds_events (sport_key, commence_time);

-- Dernier rafraîchissement par championnat
create table public.odds_leagues (
  sport_key text primary key,
  events_at timestamptz,
  odds_at timestamptz
);

alter table public.odds_events enable row level security;
alter table public.odds_leagues enable row level security;
create policy "cotes lisibles" on public.odds_events for select to authenticated using (true);
create policy "championnats lisibles" on public.odds_leagues for select to authenticated using (true);

-- Cotes de chaque bookmaker sur une proposition / une sélection : { "winamax_fr": 1.95, "betclic_fr": 1.92 }
alter table public.collective_proposals
  add column odds_by_book jsonb,
  add column odds_event_id text;
alter table public.selections
  add column odds_by_book jsonb;

-- Écriture de configuration serveur avec mise à jour (compteur de crédits restants)
create or replace function public.server_put_config(p_key text, p_value text)
returns void
language sql security definer set search_path = ''
as $$
  insert into private.config (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;
$$;
revoke execute on function public.server_put_config(text, text) from public, anon, authenticated;
grant execute on function public.server_put_config(text, text) to service_role;

-- Verrouillage : on garde les cotes par bookmaker sur le ticket collectif
create or replace function public.lock_collective(p_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  c public.collective_tickets;
  master uuid;
  total numeric := 1;
  n int;
begin
  select * into c from public.collective_tickets where id = p_id for update;
  if c.id is null then raise exception 'Collectif introuvable'; end if;
  if c.status <> 'open' then return c.master_ticket_id; end if;
  if (select auth.uid()) is not null and (select auth.uid()) <> c.created_by then
    raise exception 'Seul le créateur peut verrouiller ce collectif';
  end if;

  if c.mode = 'one_each' then
    update public.collective_proposals p set accepted = true
    where p.id in (
      select distinct on (user_id) id from public.collective_proposals
      where collective_id = p_id order by user_id, created_at
    );
  else
    update public.collective_proposals p set accepted = true
    where p.id in (
      select p2.id from public.collective_proposals p2
      left join public.collective_votes v on v.proposal_id = p2.id
      where p2.collective_id = p_id
      group by p2.id, p2.created_at
      order by count(v.user_id) desc, p2.created_at
      limit c.max_selections
    );
  end if;

  select count(*), coalesce(exp(sum(ln(coalesce(odds, 1)))), 1)
    into n, total
  from public.collective_proposals where collective_id = p_id and accepted;

  if n = 0 then
    update public.collective_tickets set status = 'locked' where id = p_id;
    return null;
  end if;

  insert into public.tickets (group_id, user_id, kind, total_odds, collective_id, is_collective, comment)
  values (c.group_id, c.created_by, case when n > 1 then 'combine' else 'simple' end,
          round(total, 2), c.id, true, c.title)
  returning id into master;

  insert into public.selections (ticket_id, position, sport, competition, event_label, fixture_id, kickoff,
                                 market, pick, line, label, odds, odds_by_book, proposed_by)
  select master, row_number() over (order by kickoff nulls last, created_at), sport, competition, event_label,
         fixture_id, kickoff, market, pick, line, label, odds, odds_by_book, user_id
  from public.collective_proposals where collective_id = p_id and accepted;

  update public.collective_tickets set status = 'locked', master_ticket_id = master where id = p_id;
  return master;
end;
$$;

-- « Je l'ai joué » : on peut préciser le bookmaker et la cote obtenue
drop function if exists public.play_ticket(uuid, numeric, text);
create or replace function public.play_ticket(
  p_ticket uuid, p_stake numeric default null, p_bookmaker text default null, p_total_odds numeric default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  src public.tickets;
  root uuid;
  new_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  select * into src from public.tickets where id = p_ticket;
  if src.id is null or not public.is_member(src.group_id) then raise exception 'Ticket introuvable'; end if;
  root := coalesce(src.copied_from, src.id);
  if not exists (select 1 from public.tickets where id = root and is_collective)
     and (select user_id from public.tickets where id = root) = (select auth.uid()) then
    raise exception 'C''est déjà ton ticket';
  end if;

  select id into new_id from public.tickets where copied_from = root and user_id = (select auth.uid());
  if new_id is not null then return new_id; end if;

  insert into public.tickets (group_id, user_id, bookmaker, kind, total_odds, stake_visible, copied_from, collective_id)
  select group_id, (select auth.uid()), coalesce(p_bookmaker, bookmaker), kind,
         coalesce(p_total_odds, total_odds),
         coalesce((select show_stakes from public.profiles where id = (select auth.uid())), false),
         root, collective_id
  from public.tickets where id = root
  returning id into new_id;

  insert into public.selections (ticket_id, position, sport, competition, event_label, fixture_id, kickoff,
                                 market, pick, line, label, odds, odds_by_book, status, live_state, settled_by, proposed_by)
  select new_id, position, sport, competition, event_label, fixture_id, kickoff,
         market, pick, line, label, odds, odds_by_book, status, live_state, settled_by, proposed_by
  from public.selections where ticket_id = root;

  insert into public.ticket_money (ticket_id, stake) values (new_id, p_stake);
  return new_id;
end;
$$;
revoke execute on function public.play_ticket(uuid, numeric, text, numeric) from public, anon;
grant execute on function public.play_ticket(uuid, numeric, text, numeric) to authenticated;
