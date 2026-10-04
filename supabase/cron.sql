-- Run once in the Supabase SQL editor after deploying the app.
-- It stores the app URL and the shared secret in Vault (never in a migration) and
-- calls the ingest route every 30 seconds with pg_net.
--
-- 1. Replace the two placeholders below.
-- 2. The secret must equal CRON_SECRET in the app's environment.

select vault.create_secret('https://YOUR-APP-DOMAIN', 'trpbb_app_url');
select vault.create_secret('YOUR-CRON-SECRET', 'trpbb_cron_secret');

select cron.schedule(
  'trpbb-ingest',
  '30 seconds',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'trpbb_app_url')
           || '/api/cron/ingest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'trpbb_cron_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $$
);

-- To pause ingestion:  select cron.unschedule('trpbb-ingest');
