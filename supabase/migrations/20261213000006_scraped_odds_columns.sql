-- Cotes lues directement sur les pages publiques de Winamax et Betclic
alter table public.odds_events
  add column if not exists winamax_id text,
  add column if not exists betclic_id text,
  add column if not exists betclic_comp text;
create index if not exists odds_events_winamax_idx on public.odds_events (winamax_id);
create index if not exists odds_events_betclic_idx on public.odds_events (betclic_id);
