-- Create Vault secrets named sama_backup_endpoint and sama_backup_schedule_key first.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if (select count(*) from vault.decrypted_secrets
      where name in ('sama_backup_endpoint', 'sama_backup_schedule_key')) <> 2 then
    raise exception 'The Sama scheduler Vault secrets are missing';
  end if;
end;
$$;

select cron.schedule(
  'sama-six-hour-backups',
  '0 */6 * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'sama_backup_endpoint'),
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-sama-schedule-key', (select decrypted_secret from vault.decrypted_secrets where name = 'sama_backup_schedule_key')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 15000
    );
  $job$
);
