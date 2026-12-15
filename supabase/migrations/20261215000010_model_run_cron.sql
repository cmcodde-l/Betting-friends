-- Passage de « Mes pronos » toutes les 2 heures : règlement, leçons, bilan, nouveaux pronostics.
select cron.schedule('app-pari-model-run', '17 */2 * * *', $$
  select net.http_post(
    url := 'https://xbegpsnpmfpralvphopk.supabase.co/functions/v1/model-run',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from private.config where key = 'cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$);
