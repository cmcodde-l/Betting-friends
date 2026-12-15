-- Pronos : l'avis brut de Gemini (g1/gx/g2) est gardé à part, le prono affiché mélange Gemini, le bookmaker et une correction par championnat.
alter table public.model_predictions
  add column if not exists g1 numeric, add column if not exists gx numeric, add column if not exists g2 numeric,
  add column if not exists calib jsonb, add column if not exists brier_g numeric;
update public.model_predictions set g1 = p1, gx = px, g2 = p2 where g1 is null;

create table if not exists public.model_runs (
  id bigserial primary key,
  at timestamptz not null default now(),
  source text not null default 'cron'
);
alter table public.model_runs enable row level security;

create or replace function public.guard_prediction() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.p1 <> old.p1 or new.px <> old.px or new.p2 <> old.p2 or new.pick <> old.pick or new.kickoff <> old.kickoff or new.analysis <> old.analysis
     or new.g1 is distinct from old.g1 or new.gx is distinct from old.gx or new.g2 is distinct from old.g2 then
    raise exception 'Un pronostic enregistré ne peut pas être modifié';
  end if;
  return new;
end $$;

create or replace function public.settle_predictions() returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.model_predictions m
     set ft_home = r.ft_home, ft_away = r.ft_away,
         outcome = case when r.ft_home > r.ft_away then '1' when r.ft_home = r.ft_away then 'X' else '2' end,
         settled_at = now()
    from public.match_results r
   where r.id = m.event_id and m.outcome is null and r.ft_home is not null and r.ft_away is not null;
  get diagnostics n = row_count;
  update public.model_predictions m
     set correct = (m.pick = m.outcome),
         brier = power(m.p1 - (m.outcome = '1')::int, 2) + power(m.px - (m.outcome = 'X')::int, 2) + power(m.p2 - (m.outcome = '2')::int, 2),
         brier_g = power(coalesce(m.g1, m.p1) - (m.outcome = '1')::int, 2) + power(coalesce(m.gx, m.px) - (m.outcome = 'X')::int, 2) + power(coalesce(m.g2, m.p2) - (m.outcome = '2')::int, 2),
         market_correct = case when m.market_pick is null then null else m.market_pick = m.outcome end,
         market_brier = case when m.market is null then null else
           power((m.market->>'p1')::numeric - (m.outcome = '1')::int, 2) + power((m.market->>'px')::numeric - (m.outcome = 'X')::int, 2) + power((m.market->>'p2')::numeric - (m.outcome = '2')::int, 2) end
   where m.outcome is not null and m.correct is null;
  return n;
end $$;
revoke all on function public.settle_predictions() from public, anon, authenticated;
grant execute on function public.settle_predictions() to service_role;

-- Écart par championnat entre ce que Gemini annonce en moyenne et ce qui arrive vraiment
create or replace function public.league_bias(p_min int default 12) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(lg, jsonb_build_object('n', n,
      'd1', act1 - pred1, 'dx', actx - predx, 'd2', act2 - pred2)), '{}'::jsonb)
  from (
    select coalesce(league, 'Autre') lg, count(*) n,
      avg(coalesce(g1, p1)) pred1, avg(coalesce(gx, px)) predx, avg(coalesce(g2, p2)) pred2,
      avg((outcome = '1')::int) act1, avg((outcome = 'X')::int) actx, avg((outcome = '2')::int) act2
    from public.model_predictions where outcome is not null group by 1 having count(*) >= p_min
  ) t;
$$;
revoke all on function public.league_bias(int) from public, anon, authenticated;
grant execute on function public.league_bias(int) to service_role;

-- model_stats : ajoute le score de Brier de Gemini seul
create or replace function public.model_stats(p_days int default 365) returns jsonb
language sql stable security definer set search_path = '' as $$
  with s as (
    select * from public.model_predictions
     where outcome is not null and kickoff > now() - make_interval(days => greatest(p_days, 1))
  ), m as (
    select greatest(p1, px, p2) as pp, s.* from s
  )
  select jsonb_build_object(
    'pending', (select count(*) from public.model_predictions where outcome is null),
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
revoke all on function public.model_stats(int) from public, anon;
grant execute on function public.model_stats(int) to authenticated, service_role;
