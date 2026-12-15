-- Garde-fou : un état « en direct » ou « terminé » reçu pour un match dont le coup d'envoi est dans plus de 15 min
-- est faux (match reporté, état resté de la veille…) : on le traite comme « à venir ».
create or replace function public.apply_match_states(p_states jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.odds_events e
     set status = case when e.commence_time > now() + interval '15 minutes' then 'prematch' else s.status end,
         score = case when e.commence_time > now() + interval '15 minutes' then null else s.score end,
         minute = case when e.commence_time > now() + interval '15 minutes' then null else s.minute end,
         ft_home = case when e.commence_time > now() + interval '15 minutes' then e.ft_home else coalesce(s.ft_home, e.ft_home) end,
         ft_away = case when e.commence_time > now() + interval '15 minutes' then e.ft_away else coalesce(s.ft_away, e.ft_away) end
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
     set result = coalesce(public.eval_market(p.market, p.pick, p.line, e.ft_home, e.ft_away), p.result),
         score = e.ft_home || '-' || e.ft_away,
         status = 'ended'
    from public.odds_events e
   where p.event_id = e.id and p.result = 'pending'
     and e.status = 'ended' and e.ft_home is not null and e.ft_away is not null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Nettoyage des états déjà faux
update public.odds_events set status = 'prematch', score = null, minute = null
 where status in ('live', 'ended') and commence_time > now() + interval '15 minutes' and ft_home is null;
update public.shared_picks p set status = 'prematch', score = null, minute = null
 where p.result = 'pending' and p.status in ('live', 'ended') and p.kickoff > now() + interval '15 minutes';
