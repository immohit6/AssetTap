-- Final programme Stage 9: emergency controls and a health snapshot for the platform owner.
-- Additive. Three switches (maintenance mode, pause new sign-ups, optional features off), revoke-all-manager-sessions, and a read-only health view.
-- Every change needs the owner role, a fresh authenticator code and a reason, and is written to the platform audit log and an append-only change list.
-- Returns, handovers' safety paths and history are never affected: "core" features stay on and staff returns do not read these switches.

create table public.system_controls (
  key text primary key check (key in ('maintenance_mode', 'registrations_paused', 'optional_features_off')),
  enabled boolean not null default false,
  reason text,
  changed_at timestamptz not null default now(),
  changed_by uuid
);
insert into public.system_controls (key) values ('maintenance_mode'), ('registrations_paused'), ('optional_features_off');
alter table public.system_controls enable row level security;
revoke all on public.system_controls from public, anon, authenticated, service_role;

create table public.system_control_changes (
  id bigint generated always as identity primary key,
  key text not null,
  enabled boolean not null,
  reason text not null check (char_length(reason) between 5 and 300),
  changed_by uuid,
  created_at timestamptz not null default now()
);
alter table public.system_control_changes enable row level security;
revoke all on public.system_control_changes from public, anon, authenticated, service_role;
revoke all on sequence public.system_control_changes_id_seq from public, anon, authenticated, service_role;
create trigger system_control_changes_no_change before update or delete on public.system_control_changes for each row execute function public._append_only_ledger();
create trigger system_control_changes_no_truncate before truncate on public.system_control_changes for each statement execute function public._append_only_ledger();

create function public._system_control(p_key text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select enabled from public.system_controls where key = p_key), false) $$;

-- What the web server needs to know on each request (service role only; the proxy caches it for a few seconds).
create function public.system_status() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select jsonb_build_object('maintenance', public._system_control('maintenance_mode'),
  'registrations_paused', public._system_control('registrations_paused'), 'optional_features_off', public._system_control('optional_features_off')) $$;

create function public.platform_system_control_set(p_key text, p_enabled boolean, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_prev boolean;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not exists (select 1 from public.platform_admins where user_id = (select auth.uid()) and role = 'owner') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select enabled into v_prev from public.system_controls where key = p_key;
  if v_prev is null then raise exception 'Unknown control'; end if;
  update public.system_controls set enabled = p_enabled, reason = v_reason, changed_at = now(), changed_by = (select auth.uid()) where key = p_key;
  insert into public.system_control_changes (key, enabled, reason, changed_by) values (p_key, p_enabled, v_reason, (select auth.uid()));
  perform public._platform_log('emergency_control', p_key || ': ' || v_reason, case when v_prev then 'on' else 'off' end, case when p_enabled then 'on' else 'off' end, null);
end;
$$;

-- Signs every manager out everywhere (their next request needs a new sign-in). Platform staff are kept signed in so the owner can carry on.
create function public.platform_revoke_manager_sessions(p_reason text) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_n integer;
begin
  if not exists (select 1 from public.platform_admins where user_id = (select auth.uid()) and role = 'owner') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  delete from auth.sessions where user_id not in (select user_id from public.platform_admins);
  get diagnostics v_n = row_count;
  perform public._platform_log('sessions_revoked', v_reason, null, v_n::text || ' sessions', null);
  return v_n;
end;
$$;

-- Read-only health snapshot for the owner. External measures (uptime, error rate, email delivery, backups) are not here: the page shows them as "Not configured".
create function public.platform_health() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select jsonb_build_object(
    'database', true,
    'controls', (select coalesce(jsonb_object_agg(key, jsonb_build_object('enabled', enabled, 'reason', reason, 'changed_at', changed_at)), '{}'::jsonb) from public.system_controls),
    'last_job', (select jsonb_build_object('at', created_at, 'ok', ok) from public.job_runs where job = 'notifications' order by id desc limit 1),
    'failed_jobs_7d', (select count(*) from public.job_runs where not ok and created_at > now() - interval '7 days'),
    'outbox_pending', (select count(*) from public.notification_outbox where status in ('pending', 'sending')),
    'outbox_oldest_minutes', (select coalesce(floor(extract(epoch from now() - min(created_at)) / 60), 0) from public.notification_outbox where status in ('pending', 'sending')),
    'outbox_dead', (select count(*) from public.notification_outbox where status = 'dead'),
    'billing_events_24h', (select count(*) from public.billing_events where received_at > now() - interval '24 hours'),
    'suspended_orgs', (select count(*) from public.org_billing where suspended_at is not null),
    'platform_actions_24h', (select count(*) from public.platform_audit_log where created_at > now() - interval '24 hours'),
    'recent_changes', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'enabled', enabled, 'reason', reason, 'at', created_at) order by id desc), '[]'::jsonb)
                         from (select * from public.system_control_changes order by id desc limit 10) c)
  ) into r;
  return r;
end;
$$;

-- Registrations: the existing function keeps its checks; the wrapper refuses first while sign-ups are paused.
alter function public.create_organization_with_facility(text, text, text, integer, text, text) rename to _create_organization_with_facility_impl;
create function public.create_organization_with_facility(
  p_org_name text, p_facility_name text, p_timezone text default 'Australia/Melbourne', p_overdue_hours integer default 12,
  p_plan text default 'starter', p_interval text default 'monthly'
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if public._system_control('registrations_paused') then raise exception 'New sign-ups are paused for a short time. Please try again later.'; end if;
  return public._create_organization_with_facility_impl(p_org_name, p_facility_name, p_timezone, p_overdue_hours, p_plan, p_interval);
end;
$$;

-- Optional features: while the switch is on, only core features (returns, history) stay available. Same order of evaluation otherwise.
alter function public._facility_has_feature(uuid, text) rename to _facility_has_feature_impl;
create function public._facility_has_feature(p_facility uuid, p_feature text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if public._system_control('optional_features_off') and not exists (select 1 from public.features where key = p_feature and core) then return false; end if;
  return public._facility_has_feature_impl(p_facility, p_feature);
end;
$$;

revoke execute on function public._system_control(text), public.system_status(), public.platform_system_control_set(text, boolean, text),
  public.platform_revoke_manager_sessions(text), public.platform_health(),
  public.create_organization_with_facility(text, text, text, integer, text, text), public._create_organization_with_facility_impl(text, text, text, integer, text, text),
  public._facility_has_feature(uuid, text), public._facility_has_feature_impl(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.system_status() to service_role;
grant execute on function public.platform_system_control_set(text, boolean, text), public.platform_revoke_manager_sessions(text), public.platform_health(),
  public.create_organization_with_facility(text, text, text, integer, text, text) to authenticated;
