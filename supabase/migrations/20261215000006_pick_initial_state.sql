-- À l'ajout d'un match du catalogue (import d'un ticket déjà commencé ou fini), on reprend tout de suite
-- son état : en cours / score / minute, et le résultat du pari si le match est terminé.
create or replace function public.init_pick_state()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare e record;
begin
  select status, score, minute, ft_home, ft_away into e from public.odds_events where id = new.event_id;
  if not found then return new; end if;
  if e.status = 'ended' and e.ft_home is not null and e.ft_away is not null then
    new.status := 'ended';
    new.score := e.ft_home || '-' || e.ft_away;
    new.result := coalesce(public.eval_market(new.market, new.pick, new.line, e.ft_home, e.ft_away), new.result);
  elsif e.status is not null and e.status <> 'prematch' then
    new.status := e.status; new.score := e.score; new.minute := e.minute;
  end if;
  return new;
end;
$$;
revoke all on function public.init_pick_state() from public, anon, authenticated;
drop trigger if exists shared_picks_init_state on public.shared_picks;
create trigger shared_picks_init_state before insert on public.shared_picks
  for each row execute function public.init_pick_state();
