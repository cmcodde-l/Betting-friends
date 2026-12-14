-- Votes 👍/👎 par match, journal d'activité, verrouillage 5 min avant le premier match,
-- « j'ai joué », infos de match (forme, classement) et résultats automatiques (Winamax).

-- ---------------------------------------------------------------------------
-- Catalogue : forme, classement, état du match et score
-- ---------------------------------------------------------------------------
alter table public.odds_events
  add column if not exists home_form text,
  add column if not exists away_form text,
  add column if not exists home_rank int,
  add column if not exists away_rank int,
  add column if not exists status text not null default 'prematch' check (status in ('prematch', 'live', 'ended')),
  add column if not exists score text,
  add column if not exists minute int,
  add column if not exists ft_home int,
  add column if not exists ft_away int;
create index if not exists odds_events_home_idx on public.odds_events (home_team, commence_time);
create index if not exists odds_events_away_idx on public.odds_events (away_team, commence_time);

alter table public.shared_picks
  add column if not exists status text not null default 'prematch' check (status in ('prematch', 'live', 'ended')),
  add column if not exists score text,
  add column if not exists minute int;

-- Qui a joué le ticket (null = pas encore répondu)
alter table public.shared_stakes add column if not exists played boolean;

-- ---------------------------------------------------------------------------
-- Votes sur chaque match du ticket
-- ---------------------------------------------------------------------------
create table public.shared_pick_votes (
  pick_id uuid not null references public.shared_picks (id) on delete cascade deferrable initially deferred,
  user_id uuid not null references public.profiles (id) on delete cascade deferrable initially deferred,
  vote smallint not null check (vote in (1, -1)),
  created_at timestamptz not null default now(),
  primary key (pick_id, user_id)
);

create or replace function public.pick_group(pid uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$ select t.group_id from public.shared_picks p join public.shared_tickets t on t.id = p.ticket_id where p.id = pid $$;
revoke execute on function public.pick_group(uuid) from public, anon;
grant execute on function public.pick_group(uuid) to authenticated, service_role;

alter table public.shared_pick_votes enable row level security;
create policy "votes visibles par le groupe" on public.shared_pick_votes
  for select to authenticated using (public.is_member(public.pick_group(pick_id)));
create policy "je vote" on public.shared_pick_votes
  for insert to authenticated with check (user_id = (select auth.uid()) and public.is_member(public.pick_group(pick_id)));
create policy "je change mon vote" on public.shared_pick_votes
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "je retire mon vote" on public.shared_pick_votes
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Journal d'activité (écrit uniquement par le serveur)
-- ---------------------------------------------------------------------------
create table public.shared_activity (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.shared_tickets (id) on delete cascade deferrable initially deferred,
  pick_id uuid,
  actor uuid references public.profiles (id) on delete set null deferrable initially deferred,
  kind text not null check (kind in ('add', 'change', 'replace', 'remove', 'result')),
  label text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index shared_activity_ticket_idx on public.shared_activity (ticket_id, created_at desc);
alter table public.shared_activity enable row level security;
create policy "activité visible par le groupe" on public.shared_activity
  for select to authenticated using (public.is_member(public.shared_group(ticket_id)));

create or replace function public.log_shared_pick()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  who uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.shared_activity (ticket_id, pick_id, actor, kind, label, detail)
    values (new.ticket_id, new.id, who, 'add', new.home || ' – ' || new.away, jsonb_build_object('pick', new.pick));
  elsif tg_op = 'DELETE' then
    if exists (select 1 from public.shared_tickets where id = old.ticket_id) then
      insert into public.shared_activity (ticket_id, pick_id, actor, kind, label, detail)
      values (old.ticket_id, old.id, who, 'remove', old.home || ' – ' || old.away, jsonb_build_object('pick', old.pick));
    end if;
  elsif new.event_id is distinct from old.event_id then
    insert into public.shared_activity (ticket_id, pick_id, actor, kind, label, detail)
    values (new.ticket_id, new.id, who, 'replace', new.home || ' – ' || new.away,
            jsonb_build_object('pick', new.pick, 'from_label', old.home || ' – ' || old.away, 'from_pick', old.pick));
  elsif new.pick is distinct from old.pick then
    insert into public.shared_activity (ticket_id, pick_id, actor, kind, label, detail)
    values (new.ticket_id, new.id, who, 'change', new.home || ' – ' || new.away, jsonb_build_object('pick', new.pick, 'from_pick', old.pick));
  elsif new.result is distinct from old.result and new.result <> 'pending' then
    insert into public.shared_activity (ticket_id, pick_id, actor, kind, label, detail)
    values (new.ticket_id, new.id, who, 'result', new.home || ' – ' || new.away, jsonb_build_object('pick', new.pick, 'result', new.result, 'score', new.score));
  end if;
  return null;
end;
$$;
create trigger shared_picks_log
  after insert or update or delete on public.shared_picks
  for each row execute function public.log_shared_pick();

-- ---------------------------------------------------------------------------
-- Verrouillage : plus d'ajout, de changement ni de retrait de match 5 min avant
-- le premier coup d'envoi du ticket. Le serveur (synchro des cotes, résultats) n'est pas bloqué.
-- ---------------------------------------------------------------------------
create or replace function public.guard_shared_pick()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  tid uuid := coalesce(new.ticket_id, old.ticket_id);
  lock_at timestamptz;
begin
  if (select auth.uid()) is null then
    return coalesce(new, old);
  end if;
  if not exists (select 1 from public.shared_tickets where id = tid) then
    return coalesce(new, old); -- suppression du ticket entier
  end if;
  if tg_op = 'UPDATE' and new.event_id = old.event_id and new.pick = old.pick then
    return new; -- résultat, cotes… : toujours possible
  end if;
  select min(kickoff) - interval '5 minutes' into lock_at from public.shared_picks where ticket_id = tid;
  if lock_at is not null and now() >= lock_at then
    raise exception 'Ticket verrouillé : le premier match commence dans moins de 5 minutes';
  end if;
  if tg_op <> 'DELETE' and new.kickoff <= now() + interval '5 minutes' then
    raise exception 'Ce match commence dans moins de 5 minutes';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger shared_picks_guard
  before insert or update or delete on public.shared_picks
  for each row execute function public.guard_shared_pick();

-- ---------------------------------------------------------------------------
-- États des matchs (direct, terminé) envoyés par la synchro, puis règlement des sélections
-- p_states = [{"wid": "123", "status": "live|ended", "score": "1-0", "minute": 67, "ft_home": 2, "ft_away": 1}]
-- ---------------------------------------------------------------------------
create or replace function public.apply_match_states(p_states jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  update public.odds_events e
     set status = s.status, score = s.score, minute = s.minute,
         ft_home = coalesce(s.ft_home, e.ft_home), ft_away = coalesce(s.ft_away, e.ft_away)
    from jsonb_to_recordset(p_states) as s(wid text, status text, score text, minute int, ft_home int, ft_away int)
   where e.winamax_id = s.wid;

  update public.shared_picks p
     set status = e.status, score = e.score, minute = e.minute
    from public.odds_events e
   where p.event_id = e.id and p.result = 'pending'
     and (p.status, p.score, p.minute) is distinct from (e.status, e.score, e.minute);

  update public.shared_picks p
     set result = case
           when (p.pick = '1' and e.ft_home > e.ft_away) or (p.pick = 'X' and e.ft_home = e.ft_away)
             or (p.pick = '2' and e.ft_home < e.ft_away) then 'won'
           else 'lost' end,
         score = e.ft_home || '-' || e.ft_away,
         status = 'ended'
    from public.odds_events e
   where p.event_id = e.id and p.result = 'pending'
     and e.status = 'ended' and e.ft_home is not null and e.ft_away is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.apply_match_states(jsonb) from public, anon, authenticated;
grant execute on function public.apply_match_states(jsonb) to service_role;

-- Temps réel
alter table public.shared_pick_votes replica identity full;
alter publication supabase_realtime add table public.shared_pick_votes, public.shared_activity;
