-- Final programme 1.1 and 1.3 (D-076): every alert kind can be switched off personally, except safety quarantines; warranty-expiry reminders.
-- Personal preferences only choose WHICH of the alerts a person already qualifies for they receive. They never widen who qualifies (that is still
-- decided by role, facility grants and the facility's own alert switch), and a safety quarantine is mandatory: it ignores the preference.

alter table public.notification_prefs drop constraint notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check
  check (kind in ('overdue', 'fault', 'maintenance', 'handover', 'task', 'missing', 'quarantine', 'warranty'));

create or replace function public.set_notification_pref(p_kind text, p_enabled boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_kind not in ('overdue', 'fault', 'maintenance', 'handover', 'task', 'missing', 'quarantine', 'warranty') then raise exception 'Unknown kind of notification'; end if;
  insert into public.notification_prefs (user_id, kind, enabled) values (v_user, p_kind, coalesce(p_enabled, true))
    on conflict (user_id, kind) do update set enabled = excluded.enabled;
end;
$$;

-- Recipients, with a "mandatory" switch that ignores personal preferences (used for safety quarantines only). The four-argument form is unchanged.
create function public._alert_recipients(p_org uuid, p_facility uuid, p_kind text, p_owners_only boolean, p_mandatory boolean)
returns table (rcpt_user_id uuid, rcpt_email text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select m.user_id, u.email::text
    from public.memberships m
    join auth.users u on u.id = m.user_id
   where m.org_id = p_org and u.email is not null
     and (case when p_owners_only then m.role = 'owner'
               else m.role in ('owner', 'org_admin')
                 or (m.role = 'facility_manager' and exists (select 1 from public.facility_grants g where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility)) end)
     and (p_mandatory or coalesce((select pr.enabled from public.notification_prefs pr where pr.user_id = m.user_id and pr.kind = p_kind), true));
$$;
revoke all on function public._alert_recipients(uuid, uuid, text, boolean, boolean) from public, anon, authenticated, service_role;
create or replace function public._alert_recipients(p_org uuid, p_facility uuid, p_kind text, p_owners_only boolean)
returns table (rcpt_user_id uuid, rcpt_email text)
language sql stable security definer
set search_path = public, pg_temp
as $$ select * from public._alert_recipients(p_org, p_facility, p_kind, p_owners_only, false) $$;

-- Quarantine alerts: their own switch for major ones; safety quarantines always reach managers.
create or replace function public._asset_hold_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.severity in ('major', 'safety') then
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select new.org_id, new.facility_id, 'asset_quarantined', 'quarantine:' || new.id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', a.id, 'asset_name', a.name, 'facility_name', f.name, 'timezone', f.timezone, 'severity', new.severity, 'placed_at', new.placed_at), now()
        from public.assets a join public.facilities f on f.id = a.facility_id
        cross join lateral public._alert_recipients(new.org_id, new.facility_id, 'quarantine', false, new.severity = 'safety') x
       where a.id = new.asset_id and f.alerts_enabled and f.archived_at is null
      on conflict (dedupe_key, recipient_user_id) do nothing;
  end if;
  return null;
end;
$$;

-- Automatic "missing" alerts now follow their own preference instead of the overdue one.
create or replace function public.auto_flag_missing(p_now timestamptz default now()) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_asset public.assets;
  v_open public.custody;
  v_flagged integer := 0;
  v_alerts integer := 0;
  v_n integer;
  v_due timestamptz;
begin
  for r in
    select c.id as custody_id, c.asset_id, f.id as facility_id, f.auto_missing_days as days
      from public.custody c
      join public.facilities f on f.id = c.facility_id
     where c.returned_at is null and f.auto_missing_days is not null
       and p_now >= coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours))
                    + make_interval(mins => f.grace_minutes) + make_interval(days => f.auto_missing_days)
     order by c.id
  loop
    -- Lock the item, then look again: it may have been returned, handed over or marked by a manager since the list was made.
    select * into v_asset from public.assets where id = r.asset_id for update skip locked;
    if v_asset.id is null or v_asset.status <> 'checked_out' then continue; end if;
    select * into v_open from public.custody where id = r.custody_id and returned_at is null;
    if v_open.id is null then continue; end if;
    perform public._end_pending_transfer(v_asset.id, 'cancelled', 'system', null, p_now);
    update public.custody set returned_at = greatest(p_now, v_open.checked_out_at) where id = v_open.id;
    update public.assets set status = 'missing', updated_at = p_now where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, note, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_open.staff_id, 'missing',
              'Marked missing automatically: not returned ' || r.days || case when r.days = 1 then ' day' else ' days' end || ' after it was due', greatest(p_now, v_open.checked_out_at));
    v_flagged := v_flagged + 1;
    v_due := coalesce(v_open.due_at, v_open.checked_out_at);
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select v_asset.org_id, v_asset.facility_id, 'missing_auto', 'missing-auto:' || v_open.id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', v_asset.id, 'asset_name', v_asset.name, 'facility_name', f.name, 'timezone', f.timezone, 'due_at', v_due, 'days', r.days), p_now
        from public.facilities f, public._alert_recipients(v_asset.org_id, v_asset.facility_id, 'missing', false) x
       where f.id = v_asset.facility_id and f.alerts_enabled
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_alerts := v_alerts + v_n;
  end loop;
  return jsonb_build_object('flagged', v_flagged, 'alerts', v_alerts);
end;
$$;

-- ------------------------------------------------------------------ warranty expiry reminders (default 30 days before)
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto', 'guest_access_ended',
                  'handover_reminder', 'handover_escalation', 'task_reminder', 'task_missed', 'task_escalation', 'asset_quarantined', 'warranty_expiry'));

-- One reminder per item per warranty date and person, whenever it runs (the de-duplication key). Looks 30 days ahead in each facility's own time zone.
-- A warranty running out changes nothing about the item: it stays available. Retired items are skipped.
create function public.warranty_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_n integer;
begin
  insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
    select a.org_id, a.facility_id, 'warranty_expiry', 'warranty:' || a.id || ':' || a.warranty_expires_on, x.rcpt_user_id, x.rcpt_email,
           jsonb_build_object('asset_id', a.id, 'asset_name', a.name, 'facility_name', f.name, 'timezone', f.timezone, 'expires_on', a.warranty_expires_on,
                              'days_left', a.warranty_expires_on - (p_now at time zone f.timezone)::date), p_now
      from public.assets a join public.facilities f on f.id = a.facility_id
      cross join lateral public._alert_recipients(a.org_id, a.facility_id, 'warranty', false) x
     where a.warranty_expires_on is not null and a.status <> 'retired' and f.alerts_enabled and f.archived_at is null
       and a.warranty_expires_on >= (p_now at time zone f.timezone)::date
       and a.warranty_expires_on <= (p_now at time zone f.timezone)::date + 30
    on conflict (dedupe_key, recipient_user_id) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('queued', v_n);
end;
$$;
revoke all on function public.warranty_sweep(timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.warranty_sweep(timestamptz) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'assettap-sweep-warranty';
    perform cron.schedule('assettap-sweep-warranty', '41 19 * * *', 'select public.warranty_sweep()');
  end if;
end;
$$;
