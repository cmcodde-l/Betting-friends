-- Classement du groupe et duel avec Betsy.
-- La recommandation de Betsy est figée au verrouillage du ticket : on garde l'historique des fiches
-- (une ligne à chaque génération) et on prend la dernière écrite avant le verrouillage.

create table if not exists public.brief_history (
  event_id text not null,
  pick text not null check (pick in ('1', 'X', '2')),
  created_at timestamptz not null,
  primary key (event_id, created_at)
);
alter table public.brief_history enable row level security;  -- aucune policy : lecture par les fonctions seulement

create or replace function public.log_brief_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.data ->> 'pick' in ('1', 'X', '2') then
    insert into public.brief_history (event_id, pick, created_at)
    values (new.event_id, new.data ->> 'pick', new.created_at)
    on conflict do nothing;
  end if;
  return null;
end $$;

drop trigger if exists trg_brief_history on public.match_briefs;
create trigger trg_brief_history after insert or update of data, created_at on public.match_briefs
  for each row execute function public.log_brief_history();

-- Les fiches déjà générées
insert into public.brief_history (event_id, pick, created_at)
select event_id, data ->> 'pick', created_at from public.match_briefs
where data ->> 'pick' in ('1', 'X', '2')
on conflict do nothing;

-- Un pronostic = un pick ajouté par un membre sur un ticket verrouillé.
-- user_id = null : ligne de Betsy.
create or replace function public.group_leaderboard(p_group uuid, p_since timestamptz default null)
returns table (
  user_id uuid, picks int, finished int, correct int,
  compared int, agreed int,
  disagreed_finished int, you_right int, betsy_right int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(p_group) then raise exception 'Accès refusé'; end if;
  return query
  with lock_at as (
    select p.ticket_id, min(p.kickoff) - interval '5 minutes' as at
    from public.shared_picks p join public.shared_tickets t on t.id = p.ticket_id
    where t.group_id = p_group group by p.ticket_id
  ),
  base as (
    select p.id, p.added_by, p.pick, p.kickoff,
      case
        when p.score ~ '^\d+-\d+$' and (p.status = 'ended' or p.result in ('won', 'lost')) then
          case when split_part(p.score, '-', 1)::int > split_part(p.score, '-', 2)::int then '1'
               when split_part(p.score, '-', 1)::int < split_part(p.score, '-', 2)::int then '2' else 'X' end
        when p.result = 'won' then p.pick
        else null end as outcome,
      (select h.pick from public.brief_history h
        where h.event_id = p.event_id and h.created_at <= l.at
        order by h.created_at desc limit 1) as betsy
    from public.shared_picks p
    join public.shared_tickets t on t.id = p.ticket_id and t.group_id = p_group
    join lock_at l on l.ticket_id = p.ticket_id
    where l.at <= now() and p.added_by is not null and p.result <> 'void'
      and (p_since is null or p.kickoff >= p_since)
  ),
  per_user as (
    select b.added_by as uid,
      count(*)::int as picks,
      count(*) filter (where b.outcome is not null)::int as finished,
      count(*) filter (where b.outcome = b.pick)::int as correct,
      count(*) filter (where b.betsy is not null)::int as compared,
      count(*) filter (where b.betsy = b.pick)::int as agreed,
      count(*) filter (where b.betsy is not null and b.betsy <> b.pick and b.outcome is not null)::int as dis,
      count(*) filter (where b.betsy is not null and b.betsy <> b.pick and b.outcome = b.pick)::int as yr,
      count(*) filter (where b.betsy is not null and b.betsy <> b.pick and b.outcome = b.betsy)::int as br
    from base b group by b.added_by
  )
  select gm.user_id, coalesce(u.picks, 0), coalesce(u.finished, 0), coalesce(u.correct, 0),
         coalesce(u.compared, 0), coalesce(u.agreed, 0), coalesce(u.dis, 0), coalesce(u.yr, 0), coalesce(u.br, 0)
  from public.group_members gm left join per_user u on u.uid = gm.user_id
  where gm.group_id = p_group
  union all
  -- Betsy : sur les pronostics du groupe pour lesquels elle avait une recommandation
  select null::uuid, count(*) filter (where b.betsy is not null)::int,
         count(*) filter (where b.betsy is not null and b.outcome is not null)::int,
         count(*) filter (where b.betsy is not null and b.outcome = b.betsy)::int,
         0, 0, 0, 0, 0
  from base b;
end $$;

revoke all on function public.group_leaderboard(uuid, timestamptz) from public, anon;
grant execute on function public.group_leaderboard(uuid, timestamptz) to authenticated;
