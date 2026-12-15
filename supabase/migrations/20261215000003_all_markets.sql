-- Import de tickets : tous les paris sont repris, pas seulement le 1N2.
-- Un pari hors 1N2 garde son libellé, sa ligne et sa cote lue sur le ticket ; il est jugé automatiquement
-- quand le match est dans le catalogue et que le marché est connu, sinon à la main.

alter table public.shared_picks
  add column if not exists market text not null default '1x2',
  add column if not exists label text,
  add column if not exists line numeric,
  add column if not exists custom_odds numeric;

alter table public.shared_picks drop constraint if exists shared_picks_pick_check;
alter table public.shared_picks add constraint shared_picks_pick_check
  check ((market = '1x2' and pick in ('1', 'X', '2')) or (market <> '1x2' and char_length(pick) between 1 and 20));
alter table public.shared_picks add constraint shared_picks_market_check
  check (market in ('1x2', 'double_chance', 'draw_no_bet', 'over_under', 'btts', 'correct_score', 'other'));
alter table public.shared_picks add constraint shared_picks_label_check check (label is null or char_length(label) <= 140);

-- Résultat d'un pari d'après le score final : 'won', 'lost', 'void', ou null si le marché ne se juge pas automatiquement.
create or replace function public.eval_market(m text, pk text, ln numeric, h int, a int) returns text
language plpgsql immutable set search_path = '' as $$
declare t int := h + a;
begin
  if m = '1x2' then
    return case when (pk = '1' and h > a) or (pk = 'X' and h = a) or (pk = '2' and h < a) then 'won' else 'lost' end;
  elsif m = 'double_chance' then
    if pk not in ('1X', 'X2', '12') then return null; end if;
    return case when (pk = '1X' and h >= a) or (pk = 'X2' and h <= a) or (pk = '12' and h <> a) then 'won' else 'lost' end;
  elsif m = 'draw_no_bet' then
    if pk not in ('1', '2') then return null; end if;
    return case when h = a then 'void' when (pk = '1' and h > a) or (pk = '2' and h < a) then 'won' else 'lost' end;
  elsif m = 'over_under' then
    -- lignes entières ou en demi seulement (les quarts de but se jugent à la main)
    if ln is null or pk not in ('over', 'under') or (ln * 2) <> floor(ln * 2) then return null; end if;
    return case when t = ln then 'void' when (pk = 'over' and t > ln) or (pk = 'under' and t < ln) then 'won' else 'lost' end;
  elsif m = 'btts' then
    if pk not in ('yes', 'no') then return null; end if;
    return case when (pk = 'yes' and h > 0 and a > 0) or (pk = 'no' and (h = 0 or a = 0)) then 'won' else 'lost' end;
  elsif m = 'correct_score' then
    if pk !~ '^\d+-\d+$' then return null; end if;
    return case when pk = h || '-' || a then 'won' else 'lost' end;
  end if;
  return null;
end $$;

create or replace function public.apply_match_states(p_states jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.odds_events e
     set status = s.status, score = s.score, minute = s.minute,
         ft_home = coalesce(s.ft_home, e.ft_home), ft_away = coalesce(s.ft_away, e.ft_away)
    from jsonb_to_recordset(p_states) as s(wid text, status text, score text, minute int, ft_home int, ft_away int)
   where e.winamax_id = s.wid;

  insert into public.match_results (id, league, country, kickoff, home_team, away_team, ft_home, ft_away)
  select e.id, e.league, e.country, e.commence_time, e.home_team, e.away_team, e.ft_home, e.ft_away
    from public.odds_events e
   where e.status = 'ended' and e.ft_home is not null and e.ft_away is not null
  on conflict (id) do nothing;

  update public.shared_picks p
     set status = e.status, score = e.score, minute = e.minute
    from public.odds_events e
   where p.event_id = e.id and p.result = 'pending'
     and (p.status, p.score, p.minute) is distinct from (e.status, e.score, e.minute);

  -- Résultat final : jugé d'après le marché ; un marché non géré reste « en attente » (à saisir à la main)
  update public.shared_picks p
     set result = coalesce(public.eval_market(p.market, p.pick, p.line, e.ft_home, e.ft_away), p.result),
         score = e.ft_home || '-' || e.ft_away,
         status = 'ended'
    from public.odds_events e
   where p.event_id = e.id and p.result = 'pending'
     and e.status = 'ended' and e.ft_home is not null and e.ft_away is not null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Le journal d'activité garde le libellé du pari
create or replace function public.log_shared_pick() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  who uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.shared_activity (ticket_id, pick_id, actor, kind, label, detail)
    values (new.ticket_id, new.id, who, 'add', new.home || ' – ' || new.away, jsonb_build_object('pick', new.pick, 'bet', new.label));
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
end $$;

-- Le classement et le duel avec Betsy ne comptent que le 1N2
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
    where l.at <= now() and p.added_by is not null and p.result <> 'void' and p.market = '1x2'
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

