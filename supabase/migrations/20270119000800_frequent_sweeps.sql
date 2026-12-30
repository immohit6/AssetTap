-- Audit finding (30 Dec 2026): overdue alerts, auto-flag missing, shift handover reminders, inspection jobs and reservation expiry ran only once a
-- day (the free Vercel plan allows one cron a day), so a phone not returned at 3 pm was not reported until 6 am. They now run every 15 minutes
-- inside the database (pg_cron, as task generation already does, D-053), and a second job asks the app to send whatever is queued.
--
-- Every sweep is safe to repeat: each alert has a dedupe key per person, jobs are unique per plan, and reservations expire once. The daily app job
-- still runs them too (harmless). Where pg_cron or pg_net is missing (the test database) nothing is scheduled.

-- The sweeps, in the daily job's order (auto-flag missing first, so a flagged item is not also reported as overdue). One failing never stops the rest.
create function public.run_frequent_sweeps(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_out jsonb := '{}'::jsonb;
begin
  begin v_out := v_out || jsonb_build_object('auto_flag_missing', public.auto_flag_missing(p_now));
  exception when others then v_out := v_out || jsonb_build_object('auto_flag_missing', jsonb_build_object('error', sqlstate)); end;
  begin v_out := v_out || jsonb_build_object('sweep_alerts', public.sweep_alerts(p_now));
  exception when others then v_out := v_out || jsonb_build_object('sweep_alerts', jsonb_build_object('error', sqlstate)); end;
  begin v_out := v_out || jsonb_build_object('handover_sweep', public.handover_sweep(p_now));
  exception when others then v_out := v_out || jsonb_build_object('handover_sweep', jsonb_build_object('error', sqlstate)); end;
  begin v_out := v_out || jsonb_build_object('sweep_jobs', to_jsonb(public.sweep_jobs(p_now)));
  exception when others then v_out := v_out || jsonb_build_object('sweep_jobs', jsonb_build_object('error', sqlstate)); end;
  begin v_out := v_out || jsonb_build_object('dock_sweep', public.dock_sweep(p_now));
  exception when others then v_out := v_out || jsonb_build_object('dock_sweep', jsonb_build_object('error', sqlstate)); end;
  return v_out;
end;
$$;
revoke all on function public.run_frequent_sweeps(timestamptz) from public, anon, authenticated, service_role;

-- Asks the app to send queued e-mail (POST /api/jobs/send with the job secret). It reads two Vault secrets the owner adds once per project:
--   assettap_app_url      the app's address, e.g. https://assettap-staging.vercel.app
--   assettap_cron_secret  the same value as CRON_SECRET in Vercel
-- Until both exist it does nothing and says so. The secret never leaves the database except in that one request's header.
create function public.request_send_job() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_url text; v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return 'not_available'; end if;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'assettap_app_url' limit 1$q$ into v_url;
  execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'assettap_cron_secret' limit 1$q$ into v_secret;
  if v_url is null or v_secret is null or v_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$' or char_length(v_secret) < 32 then return 'not_configured'; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 30000)'
    using rtrim(v_url, '/') || '/api/jobs/send', jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'), '{}'::jsonb;
  return 'requested';
end;
$$;
revoke all on function public.request_send_job() from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname in ('assettap-frequent-sweeps', 'assettap-send-email');
    perform cron.schedule('assettap-frequent-sweeps', '3,18,33,48 * * * *', 'select public.run_frequent_sweeps()');
    if exists (select 1 from pg_available_extensions where name = 'pg_net') then
      create extension if not exists pg_net;
      -- Two minutes after the sweeps, so what they queued goes out in the same quarter hour.
      perform cron.schedule('assettap-send-email', '5,20,35,50 * * * *', 'select public.request_send_job()');
    end if;
  end if;
end;
$$;
