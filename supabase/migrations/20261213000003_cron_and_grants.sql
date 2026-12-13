-- App-pari : droits d'exécution et tâche planifiée de suivi en direct

-- Les fonctions de l'app ne sont appelables que par des utilisateurs connectés
revoke execute on function public.create_group(text) from public, anon;
revoke execute on function public.join_group(text) from public, anon;
revoke execute on function public.lock_collective(uuid) from public, anon;
revoke execute on function public.play_ticket(uuid, numeric, text) from public, anon;
revoke execute on function public.settle_ticket(uuid, text, numeric) from public, anon;
revoke execute on function public.group_stats(uuid) from public, anon;
grant execute on function public.create_group(text) to authenticated;
grant execute on function public.join_group(text) to authenticated;
grant execute on function public.lock_collective(uuid) to authenticated, service_role;
grant execute on function public.play_ticket(uuid, numeric, text) to authenticated;
grant execute on function public.settle_ticket(uuid, text, numeric) to authenticated;
grant execute on function public.group_stats(uuid) to authenticated;

-- Toutes les minutes : verrouillage des collectifs + suivi des matchs en cours.
-- La fonction live-sync vérifie le secret stocké dans private.config.
select cron.schedule(
  'app-pari-live-sync',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://xbegpsnpmfpralvphopk.supabase.co/functions/v1/live-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from private.config where key = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $$
);
