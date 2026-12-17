-- Classement : on tient compte des cotes. Chaque pari terminé vaut une mise fixe de 1 unité :
-- gagné = +(cote − 1), perdu = −1. La cote est celle saisie sur le pari, sinon la moyenne des bookmakers.
drop function if exists public.group_leaderboard(uuid, timestamptz);
create function public.group_leaderboard(p_group uuid, p_since timestamptz default null)
returns table (
  user_id uuid, picks int, finished int, correct int,
  compared int, agreed int,
  disagreed_finished int, you_right int, betsy_right int,
  profit numeric, odds_avg numeric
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
  base0 as (
    select p.id, p.added_by, p.pick, p.kickoff, p.odds, p.custom_odds,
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
    where l.at <= now() and p.added_by is not null and p.result <> 'void' and p.market = '1x2'
      and (p_since is null or p.kickoff >= p_since)
  ),
  base as (
    select b.*,
      coalesce(b.custom_odds, (select avg((e.value ->> b.pick)::numeric) from jsonb_each(b.odds) e
                               where jsonb_typeof(e.value) = 'object' and e.value ->> b.pick is not null)) as odd,
      (select avg((e.value ->> b.betsy)::numeric) from jsonb_each(b.odds) e
        where b.betsy is not null and jsonb_typeof(e.value) = 'object' and e.value ->> b.betsy is not null) as betsy_odd
    from base0 b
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
      count(*) filter (where b.betsy is not null and b.betsy <> b.pick and b.outcome = b.betsy)::int as br,
      coalesce(sum(case when b.outcome = b.pick then b.odd - 1 else -1 end) filter (where b.outcome is not null and b.odd is not null), 0) as profit,
      avg(b.odd) filter (where b.outcome is not null) as odds_avg
    from base b group by b.added_by
  )
  select gm.user_id, coalesce(u.picks, 0), coalesce(u.finished, 0), coalesce(u.correct, 0),
         coalesce(u.compared, 0), coalesce(u.agreed, 0), coalesce(u.dis, 0), coalesce(u.yr, 0), coalesce(u.br, 0),
         round(coalesce(u.profit, 0), 2), round(u.odds_avg, 2)
  from public.group_members gm left join per_user u on u.uid = gm.user_id
  where gm.group_id = p_group
  union all
  -- Betsy : sur les pronostics du groupe pour lesquels elle avait une recommandation
  select null::uuid, count(*) filter (where b.betsy is not null)::int,
         count(*) filter (where b.betsy is not null and b.outcome is not null)::int,
         count(*) filter (where b.betsy is not null and b.outcome = b.betsy)::int,
         0, 0, 0, 0, 0,
         round(coalesce(sum(case when b.outcome = b.betsy then b.betsy_odd - 1 else -1 end)
           filter (where b.betsy is not null and b.outcome is not null and b.betsy_odd is not null), 0), 2),
         round(avg(b.betsy_odd) filter (where b.betsy is not null and b.outcome is not null), 2)
  from base b;
end $$;

revoke all on function public.group_leaderboard(uuid, timestamptz) from public, anon;
grant execute on function public.group_leaderboard(uuid, timestamptz) to authenticated;
