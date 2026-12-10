-- Run once in the hosted project's SQL Editor after the site is live.
-- Store the site's HTTPS origin and matching CRON_SECRET in Supabase Vault
-- as peermock_app_url and peermock_cron_secret before running this script.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'peermock_app_url' and decrypted_secret ~ '^https://[^/]+/?$'
  ) or not exists (
    select 1 from vault.decrypted_secrets
    where name = 'peermock_cron_secret' and length(decrypted_secret) >= 32
  ) then
    raise exception 'Set the HTTPS origin and CRON_SECRET in Supabase Vault before scheduling PeerMock notifications';
  end if;
end
$$;

select cron.schedule(
  'peermock-send-notifications',
  '*/5 * * * *',
  $job$
  select net.http_get(
    url := rtrim(site.decrypted_secret, '/') || '/api/cron',
    headers := jsonb_build_object('Authorization', 'Bearer ' || secret.decrypted_secret),
    timeout_milliseconds := 60000
  )
  from vault.decrypted_secrets as site
  cross join vault.decrypted_secrets as secret
  where site.name = 'peermock_app_url' and secret.name = 'peermock_cron_secret';
  $job$
);
