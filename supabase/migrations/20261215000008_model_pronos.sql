-- « Mes pronos » : pronostics IA enregistrés AVANT le match, réglés d'après le résultat réel, puis mesurés
-- (réussite, calibration, comparaison avec le favori du bookmaker). Les bilans servent de consignes à l'IA.
create table if not exists public.model_predictions (
  event_id text primary key,
  league text, country text,
  kickoff timestamptz not null,
  home text not null, away text not null,
  p1 numeric not null check (p1 between 0 and 1),
  px numeric not null check (px between 0 and 1),
  p2 numeric not null check (p2 between 0 and 1),
  pick text not null check (pick in ('1', 'X', '2')),
  confidence text,
  analysis jsonb not null default '{}'::jsonb,
  market jsonb,                       -- probabilités du bookmaker (sans marge) au moment du prono
  market_pick text,
  model text,
  notes_id bigint,                    -- bilan fourni à l'IA pour ce prono
  created_at timestamptz not null default now(),
  outcome text check (outcome in ('1', 'X', '2')),
  ft_home int, ft_away int,
  correct boolean, brier numeric, market_correct boolean, market_brier numeric,
  settled_at timestamptz,
  lesson text
);
create index if not exists model_predictions_kickoff_idx on public.model_predictions (kickoff desc);
create index if not exists model_predictions_open_idx on public.model_predictions (kickoff) where outcome is null;

alter table public.model_predictions enable row level security;
drop policy if exists "pronos lisibles" on public.model_predictions;
create policy "pronos lisibles" on public.model_predictions for select to authenticated using (true);

-- Un prono ne se réécrit pas : seules les colonnes de règlement et la leçon peuvent changer
create or replace function public.guard_prediction() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.p1 <> old.p1 or new.px <> old.px or new.p2 <> old.p2 or new.pick <> old.pick or new.kickoff <> old.kickoff or new.analysis <> old.analysis then
    raise exception 'Un pronostic enregistré ne peut pas être modifié';
  end if;
  return new;
end $$;
drop trigger if exists model_predictions_guard on public.model_predictions;
create trigger model_predictions_guard before update on public.model_predictions for each row execute function public.guard_prediction();

create table if not exists public.model_notes (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  n_settled int not null default 0,
  text text not null,
  stats jsonb
);
alter table public.model_notes enable row level security;
drop policy if exists "notes lisibles" on public.model_notes;
create policy "notes lisibles" on public.model_notes for select to authenticated using (true);

-- Règlement : résultat réel, réussite, score de Brier (plus bas = mieux) du modèle et du bookmaker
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
         market_correct = case when m.market_pick is null then null else m.market_pick = m.outcome end,
         market_brier = case when m.market is null then null else
           power((m.market->>'p1')::numeric - (m.outcome = '1')::int, 2) + power((m.market->>'px')::numeric - (m.outcome = 'X')::int, 2) + power((m.market->>'p2')::numeric - (m.outcome = '2')::int, 2) end
   where m.outcome is not null and m.correct is null;
  return n;
end $$;
revoke all on function public.settle_predictions() from public, anon, authenticated;
grant execute on function public.settle_predictions() to service_role;

-- Statistiques du modèle sur les matchs réglés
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
