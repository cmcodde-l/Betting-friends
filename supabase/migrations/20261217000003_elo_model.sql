-- Modèle Elo avec contexte, en concurrence avec l'analyse IA de Betsy (sélectionnable dans l'app).
-- Ratings appris sur nos résultats (match_results), amorcés par le contexte : classement, forme, avantage du terrain.
-- Le contexte pèse 4/(4+matchs connus) : il s'efface à mesure que l'historique grandit.

create table if not exists public.elo_ratings (
  team text primary key, rating numeric not null default 1500, games int not null default 0, updated_at timestamptz not null default now()
);
create table if not exists public.elo_games (match_id text primary key);
alter table public.elo_ratings enable row level security;
alter table public.elo_games enable row level security;

create table if not exists public.elo_predictions (like public.model_predictions including defaults);
alter table public.elo_predictions add primary key (event_id);
alter table public.elo_predictions enable row level security;
drop policy if exists "elo lisibles" on public.elo_predictions;
create policy "elo lisibles" on public.elo_predictions for select using (true);
drop trigger if exists elo_guard on public.elo_predictions;
create trigger elo_guard before update on public.elo_predictions for each row execute function public.guard_prediction();

-- [p1, px, p2] d'après l'écart de notes (domicile − extérieur, avantage du terrain compris)
create or replace function public.elo_probs(dr numeric) returns numeric[] language sql immutable set search_path = '' as $$
  with x as (select 1 / (1 + power(10, -dr / 400)) as e, 0.28 * exp(-power(dr / 450, 2)) as pd),
       y as (select greatest(e - pd / 2, 0.03) a, pd b, greatest(1 - e - pd / 2, 0.03) c from x)
  select array[a / (a + b + c), b / (a + b + c), c / (a + b + c)] from y
$$;

-- Contexte : points Elo ajoutés selon le classement (±150) et la forme sur 5 matchs (±40)
create or replace function public.elo_prior(p_rank int, p_n int, p_form text) returns numeric language sql immutable set search_path = '' as $$
  select coalesce(case when p_rank is null then 0 else greatest(least(150 * (1 - 2 * (p_rank - 1)::numeric / greatest(p_n - 1, 1)), 150), -150) end, 0)
       + coalesce(case when p_form is null or length(regexp_replace(p_form, '[^WDL]', '', 'g')) = 0 then 0 else
           ((length(regexp_replace(p_form, '[^W]', '', 'g')) * 3 + length(regexp_replace(p_form, '[^D]', '', 'g')))::numeric
             / (3 * length(regexp_replace(p_form, '[^WDL]', '', 'g'))) - 0.5) * 80 end, 0)
$$;

-- Apprentissage : rejoue les matchs terminés pas encore traités, dans l'ordre
create or replace function public.elo_update() returns int language plpgsql security definer set search_path = '' as $$
declare r record; rh numeric; ra numeric; dr numeric; e numeric; s numeric; k numeric; d numeric; n int := 0;
begin
  for r in
    select m.* from public.match_results m
    where m.ft_home is not null and m.ft_away is not null and not exists (select 1 from public.elo_games g where g.match_id = m.id)
    order by m.kickoff, m.id
  loop
    insert into public.elo_ratings (team) values (r.home_team), (r.away_team) on conflict do nothing;
    select rating into rh from public.elo_ratings where team = r.home_team;
    select rating into ra from public.elo_ratings where team = r.away_team;
    dr := rh + 60 - ra;
    e := 1 / (1 + power(10, -dr / 400));
    s := case when r.ft_home > r.ft_away then 1 when r.ft_home = r.ft_away then 0.5 else 0 end;
    k := 28 * (1 + 0.6 * ln(1 + abs(r.ft_home - r.ft_away)));  -- les gros scores comptent un peu plus
    d := k * (s - e);
    update public.elo_ratings set rating = rating + d, games = games + 1, updated_at = now() where team = r.home_team;
    update public.elo_ratings set rating = rating - d, games = games + 1, updated_at = now() where team = r.away_team;
    insert into public.elo_games (match_id) values (r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Règlement des pronos Elo (comme settle_predictions pour Betsy)
create or replace function public.elo_settle() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.elo_predictions m
     set ft_home = r.ft_home, ft_away = r.ft_away,
         outcome = case when r.ft_home > r.ft_away then '1' when r.ft_home = r.ft_away then 'X' else '2' end,
         settled_at = now()
    from public.match_results r
   where r.id = m.event_id and m.outcome is null and r.ft_home is not null and r.ft_away is not null;
  get diagnostics n = row_count;
  update public.elo_predictions m
     set correct = (m.pick = m.outcome),
         brier = power(m.p1 - (m.outcome = '1')::int, 2) + power(m.px - (m.outcome = 'X')::int, 2) + power(m.p2 - (m.outcome = '2')::int, 2),
         brier_g = power(m.p1 - (m.outcome = '1')::int, 2) + power(m.px - (m.outcome = 'X')::int, 2) + power(m.p2 - (m.outcome = '2')::int, 2),
         market_correct = case when m.market_pick is null then null else m.market_pick = m.outcome end,
         market_brier = case when m.market is null then null else
           power((m.market->>'p1')::numeric - (m.outcome = '1')::int, 2) + power((m.market->>'px')::numeric - (m.outcome = 'X')::int, 2) + power((m.market->>'p2')::numeric - (m.outcome = '2')::int, 2) end
   where m.outcome is not null and m.correct is null;
  return n;
end $$;

-- Pronos des matchs des 72 prochaines heures, figés à la création
create or replace function public.elo_predict() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with up as (
    select e.*, (select max(greatest(coalesce(x.home_rank, 0), coalesce(x.away_rank, 0))) from public.odds_events x where x.league is not distinct from e.league) as lg_n
    from public.odds_events e
    where e.commence_time > now() and e.commence_time < now() + interval '72 hours' and coalesce(e.status, '') not in ('live', 'ended')
      and not exists (select 1 from public.elo_predictions p where p.event_id = e.id)
  ),
  mk as (
    select u.id,
      avg((1 / (v.value->>'1')::numeric) / ((1 / (v.value->>'1')::numeric) + (1 / (v.value->>'X')::numeric) + (1 / (v.value->>'2')::numeric))) as m1,
      avg((1 / (v.value->>'X')::numeric) / ((1 / (v.value->>'1')::numeric) + (1 / (v.value->>'X')::numeric) + (1 / (v.value->>'2')::numeric))) as mx,
      avg((1 / (v.value->>'2')::numeric) / ((1 / (v.value->>'1')::numeric) + (1 / (v.value->>'X')::numeric) + (1 / (v.value->>'2')::numeric))) as m2,
      avg((v.value->>'1')::numeric) as o1, avg((v.value->>'X')::numeric) as ox, avg((v.value->>'2')::numeric) as o2
    from up u, jsonb_each(u.odds) v
    where jsonb_typeof(v.value) = 'object' and v.value ?& array['1', 'X', '2']
      and (v.value->>'1')::numeric > 1 and (v.value->>'X')::numeric > 1 and (v.value->>'2')::numeric > 1
    group by u.id
  ),
  calc as (
    select u.id, u.league, u.country, u.commence_time, u.home_team, u.away_team, u.home_form, u.away_form, u.home_rank, u.away_rank,
      coalesce(rh.rating, 1500) + public.elo_prior(u.home_rank, greatest(u.lg_n, 10), u.home_form) * 4.0 / (4 + coalesce(rh.games, 0)) as eh,
      coalesce(ra.rating, 1500) + public.elo_prior(u.away_rank, greatest(u.lg_n, 10), u.away_form) * 4.0 / (4 + coalesce(ra.games, 0)) as ea,
      coalesce(rh.games, 0) as gh, coalesce(ra.games, 0) as ga,
      mk.m1, mk.mx, mk.m2, mk.o1, mk.ox, mk.o2
    from up u join mk on mk.id = u.id
    left join public.elo_ratings rh on rh.team = u.home_team
    left join public.elo_ratings ra on ra.team = u.away_team
  ),
  pr as (select c.*, public.elo_probs(c.eh + 60 - c.ea) as p from calc c)
  insert into public.elo_predictions (event_id, league, country, kickoff, home, away, p1, px, p2, pick, confidence, analysis, market, market_pick, model, calib)
  select pr.id, pr.league, pr.country, pr.commence_time, pr.home_team, pr.away_team,
    round(pr.p[1], 4), round(pr.p[2], 4), round(pr.p[3], 4),
    case when pr.p[1] >= pr.p[2] and pr.p[1] >= pr.p[3] then '1' when pr.p[3] >= pr.p[2] then '2' else 'X' end,
    case when greatest(pr.p[1], pr.p[2], pr.p[3]) >= 0.55 then 'forte' when greatest(pr.p[1], pr.p[2], pr.p[3]) >= 0.42 then 'moyenne' else 'faible' end,
    jsonb_build_object(
      'summary', format('Elo : %s %s (+60 à domicile) contre %s %s.', pr.home_team, round(pr.eh), pr.away_team, round(pr.ea)),
      'reasons', to_jsonb(array_remove(array[
        case when pr.home_rank is not null and pr.away_rank is not null then format('Classement : %se contre %se', pr.home_rank, pr.away_rank) end,
        case when pr.home_form is not null and pr.away_form is not null then format('Forme récente : %s contre %s', pr.home_form, pr.away_form) end,
        'Avantage du terrain : environ +60 points Elo',
        format('Matchs connus du modèle : %s pour %s, %s pour %s', pr.gh, pr.home_team, pr.ga, pr.away_team)
      ], null)),
      'caution', case when least(pr.gh, pr.ga) < 3 then 'Peu de matchs connus pour au moins une équipe : le modèle s''appuie surtout sur le classement et la forme.' end
    ),
    jsonb_build_object('p1', round(pr.m1, 4), 'px', round(pr.mx, 4), 'p2', round(pr.m2, 4), 'book', 'moyenne',
      'odds', jsonb_build_object('1', round(pr.o1, 2), 'X', round(pr.ox, 2), '2', round(pr.o2, 2))),
    case when pr.m1 >= pr.mx and pr.m1 >= pr.m2 then '1' when pr.m2 >= pr.mx then '2' else 'X' end,
    'elo-v1',
    jsonb_build_object('elo_home', round(pr.eh), 'elo_away', round(pr.ea), 'home_advantage', 60)
  from pr
  on conflict (event_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.elo_refresh() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int; c int;
begin
  a := public.elo_update();
  b := public.elo_settle();
  c := public.elo_predict();
  return jsonb_build_object('learned', a, 'settled', b, 'created', c);
end $$;
revoke all on function public.elo_update(), public.elo_settle(), public.elo_predict(), public.elo_refresh() from public, anon;
grant execute on function public.elo_refresh() to authenticated;

-- Bilan par moteur : 'betsy' (IA) ou 'elo'
drop function if exists public.model_stats(integer);
create function public.model_stats(p_days integer default 365, p_engine text default 'betsy')
returns jsonb language sql stable security definer set search_path = '' as $$
  with src as (
    select * from public.model_predictions where p_engine = 'betsy'
    union all
    select * from public.elo_predictions where p_engine = 'elo'
  ), s as (
    select * from src where outcome is not null and kickoff > now() - make_interval(days => greatest(p_days, 1))
  ), m as (
    select greatest(p1, px, p2) as pp, s.* from s
  )
  select jsonb_build_object(
    'pending', (select count(*) from src where outcome is null),
    'settled', (select count(*) from s),
    'accuracy', (select avg(correct::int) from s),
    'market_accuracy', (select avg(market_correct::int) from s where market_correct is not null),
    'market_n', (select count(*) from s where market_correct is not null),
    'brier', (select avg(brier) from s),
    'brier_g', (select avg(brier_g) from s),
    'market_brier', (select avg(market_brier) from s where market_brier is not null),
    'avg_conf', (select avg(pp) from m),
    'by_confidence', coalesce((select jsonb_agg(jsonb_build_object('key', confidence, 'n', n, 'acc', acc) order by ord) from (
        select confidence, count(*) n, avg(correct::int) acc, case confidence when 'forte' then 1 when 'moyenne' then 2 else 3 end ord from s group by confidence) x), '[]'),
    'by_pick', coalesce((select jsonb_agg(jsonb_build_object('key', pick, 'n', n, 'acc', acc, 'actual', actual) order by pick) from (
        select pick, count(*) n, avg(correct::int) acc, (select count(*) from s s2 where s2.outcome = s1.pick) actual from s s1 group by pick) x), '[]'),
    'by_league', coalesce((select jsonb_agg(jsonb_build_object('key', league, 'n', n, 'acc', acc, 'market', mk) order by n desc) from (
        select coalesce(league, 'Autre') league, count(*) n, avg(correct::int) acc, avg(market_correct::int) mk from s group by 1 having count(*) >= 5 limit 12) x), '[]'),
    'calibration', coalesce((select jsonb_agg(jsonb_build_object('bucket', b, 'n', n, 'predicted', pred, 'actual', act) order by b) from (
        select least(floor(pp * 10) * 10, 70) b, count(*) n, avg(pp) pred, avg(correct::int) act from m group by 1) x), '[]'),
    'draws', jsonb_build_object('predicted', (select count(*) from s where pick = 'X'), 'actual', (select count(*) from s where outcome = 'X'))
  );
$$;
revoke all on function public.model_stats(integer, text) from public, anon;
grant execute on function public.model_stats(integer, text) to authenticated, service_role;

select cron.unschedule('app-pari-elo') where exists (select 1 from cron.job where jobname = 'app-pari-elo');
select cron.schedule('app-pari-elo', '*/30 * * * *', 'select public.elo_refresh()');

select public.elo_refresh();
