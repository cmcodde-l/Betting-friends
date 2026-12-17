-- Historique pour nourrir Elo : résultats 2026/27 de 16 championnats (football-data.co.uk, CSV gratuits), chargés via pg_net
-- dans hist_results puis copiés dans match_results (id « fd:… »). Les noms d'équipes sont ramenés aux nôtres (team_alias / hist_name).
-- Les lignes de données ne sont pas rejouées ici : ce fichier garde seulement la structure.
create table if not exists public.team_alias (hist text primary key, ours text not null);
alter table public.team_alias enable row level security;
create table if not exists public.hist_results (
  code text not null, league text not null, kickoff timestamptz not null, home text not null, away text not null, hg int not null, ag int not null,
  primary key (code, kickoff, home, away)
);
alter table public.hist_results enable row level security;
-- elo_base(league, country) et elo_update() (note de départ selon la division) : voir la base de données.
