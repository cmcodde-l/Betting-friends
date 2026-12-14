-- Fiches de match rédigées par Claude (mises en cache, partagées par tous) et
-- historique des résultats (pour donner les derniers scores des équipes).

create table public.match_briefs (
  event_id text primary key,
  data jsonb not null,
  model text,
  created_at timestamptz not null default now()
);
alter table public.match_briefs enable row level security;
create policy "fiches lisibles" on public.match_briefs for select to authenticated using (true);

create table public.match_results (
  id text primary key,          -- identifiant du match dans le catalogue
  league text,
  country text,
  kickoff timestamptz not null,
  home_team text not null,
  away_team text not null,
  ft_home int not null,
  ft_away int not null,
  created_at timestamptz not null default now()
);
create index match_results_home_idx on public.match_results (home_team, kickoff desc);
create index match_results_away_idx on public.match_results (away_team, kickoff desc);
alter table public.match_results enable row level security;
create policy "résultats lisibles" on public.match_results for select to authenticated using (true);

-- Les matchs terminés sont aussi gardés dans l'historique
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
