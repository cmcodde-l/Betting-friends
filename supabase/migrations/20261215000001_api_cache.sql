-- Cache serveur des données externes (stats, blessés, face-à-face) : économise le quota gratuit de la source.
create table public.api_cache (
  key text primary key,
  data jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.api_cache enable row level security; -- aucune policy : lisible uniquement par le serveur (service_role)
