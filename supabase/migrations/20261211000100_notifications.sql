-- AssetTap Wave D / M3.3 and M3.4: notification outbox and overdue/fault alerts (additive).
-- Nothing here sends mail by itself. Alerts are written to an outbox (one row per recipient, de-duplicated), and a separate
-- worker (the job route plus a real email provider, M7.1/M7.2) claims rows, sends them and reports back, with retries and
-- a dead-letter state. Alerts are OFF for every facility until a manager turns them on.

alter table public.facilities add column alerts_enabled boolean not null default false;
alter table public.facilities add column escalate_after_minutes integer not null default 120 check (escalate_after_minutes between 5 and 10080);

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed'));

-- Which kinds of mail a person wants. Kinds that are not "critical" can be switched off; there is no row until they choose.
create table public.notification_prefs (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('overdue', 'fault')),
  enabled boolean not null default true,
  primary key (user_id, kind)
);
alter table public.notification_prefs enable row level security;
create policy notification_prefs_select on public.notification_prefs for select to authenticated using (user_id = (select auth.uid()));
grant select on public.notification_prefs to authenticated;

create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null references public.facilities (id),
  kind text not null check (kind in ('overdue_manager', 'overdue_owner', 'fault')),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  recipient_user_id uuid not null references auth.users (id) on delete cascade,
  recipient_email text not null,
  payload jsonb not null,                      -- ids, asset and facility names, times: never staff names, notes or PINs
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text check (last_error is null or char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (dedupe_key, recipient_user_id)       -- the same alert is never queued twice for the same person
);
create index notification_outbox_due on public.notification_outbox (next_attempt_at) where status in ('pending', 'sending');
create index notification_outbox_facility_fk on public.notification_outbox (facility_id);
create index notification_outbox_org_fk on public.notification_outbox (org_id);
create index notification_outbox_user_fk on public.notification_outbox (recipient_user_id);
alter table public.notification_outbox enable row level security;      -- no policies: only the functions below touch it
revoke all on public.notification_outbox from public, anon, authenticated, service_role;

create function public.set_notification_pref(p_kind text, p_enabled boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_kind not in ('overdue', 'fault') then raise exception 'Unknown kind of notification'; end if;
  insert into public.notification_prefs (user_id, kind, enabled) values (v_user, p_kind, coalesce(p_enabled, true))
    on conflict (user_id, kind) do update set enabled = excluded.enabled;
end;
$$;

create function public.set_alert_settings(p_facility_id uuid, p_enabled boolean, p_escalate_minutes integer) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_escalate_minutes is null or p_escalate_minutes not between 5 and 10080 then raise exception 'Escalation must be between 5 minutes and 7 days'; end if;
  update public.facilities set alerts_enabled = coalesce(p_enabled, false), escalate_after_minutes = p_escalate_minutes where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'alert_settings_changed', v_fac.id,
    case when coalesce(p_enabled, false) then 'on' else 'off' end || ', escalate after ' || p_escalate_minutes || ' min');
end;
$$;
revoke all on function public.set_notification_pref(text, boolean), public.set_alert_settings(uuid, boolean, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_notification_pref(text, boolean), public.set_alert_settings(uuid, boolean, integer) to authenticated;

-- Who should hear about something at a facility: owners and administrators of the organisation, plus facility managers granted
-- that facility (not for owner-only escalations), minus anyone who switched that kind off. Needs an e-mail address.
create function public._alert_recipients(p_org uuid, p_facility uuid, p_kind text, p_owners_only boolean)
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
     and coalesce((select pr.enabled from public.notification_prefs pr where pr.user_id = m.user_id and pr.kind = p_kind), true);
$$;
revoke all on function public._alert_recipients(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;

-- One pass over every facility that has alerts on. Safe to run as often as you like: an alert is queued once per person
-- (the de-duplication key), whether the pass runs once or a thousand times.
--   overdue_manager: past due plus grace          -> managers
--   overdue_owner:   still out after the escalation time -> owners only
--   fault:           a fault was reported in the last 24 hours -> managers
create function public.sweep_alerts(p_now timestamptz default now()) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_n integer;
  v_overdue integer := 0;
  v_escalated integer := 0;
  v_faults integer := 0;
begin
  for r in
    select c.id as custody_id, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone,
           coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) as due_at, f.grace_minutes, f.escalate_after_minutes
      from public.custody c
      join public.assets a on a.id = c.asset_id
      join public.facilities f on f.id = c.facility_id
     where c.returned_at is null and a.status = 'checked_out' and f.alerts_enabled
       and p_now > coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) + make_interval(mins => f.grace_minutes)
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'overdue_manager', 'overdue:' || r.custody_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                'due_at', r.due_at, 'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'overdue', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_overdue := v_overdue + v_n;

    if p_now > r.due_at + make_interval(mins => r.grace_minutes + r.escalate_after_minutes) then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'overdue_owner', 'overdue-escalated:' || r.custody_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                  'due_at', r.due_at, 'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'overdue', true) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_escalated := v_escalated + v_n;
    end if;
  end loop;

  for r in
    select e.id as event_id, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone, e.created_at
      from public.asset_events e
      join public.assets a on a.id = e.asset_id
      join public.facilities f on f.id = e.facility_id
     where e.type = 'fault_reported' and f.alerts_enabled and e.created_at <= p_now and e.created_at > p_now - interval '24 hours'
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'fault', 'fault:' || r.event_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone, 'reported_at', r.created_at), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'fault', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_faults := v_faults + v_n;
  end loop;

  return jsonb_build_object('overdue', v_overdue, 'escalated', v_escalated, 'faults', v_faults);
end;
$$;

-- Worker side. claim_notifications leases rows for 15 minutes so a worker that dies mid-send does not lose them, and two workers
-- never get the same row. complete_notification records the outcome: sent, retry with backoff (1, 5, 15, 60, 240 minutes), or dead after 6 tries.
create function public.claim_notifications(p_limit integer default 20, p_now timestamptz default now()) returns setof public.notification_outbox
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  return query
  update public.notification_outbox o
     set status = 'sending', attempts = o.attempts + 1, next_attempt_at = p_now + interval '15 minutes'
   where o.id in (
     select x.id from public.notification_outbox x
      where x.status in ('pending', 'sending') and x.next_attempt_at <= p_now
      order by x.next_attempt_at, x.id
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
      for update skip locked)
  returning o.*;
end;
$$;

create function public.complete_notification(p_id uuid, p_ok boolean, p_error text default null, p_now timestamptz default now()) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_o public.notification_outbox;
begin
  select * into v_o from public.notification_outbox where id = p_id for update;
  if v_o.id is null or v_o.status <> 'sending' then return; end if;
  if p_ok then
    update public.notification_outbox set status = 'sent', sent_at = p_now, last_error = null where id = v_o.id;
  elsif v_o.attempts >= 6 then
    update public.notification_outbox set status = 'dead', last_error = left(coalesce(p_error, 'failed'), 300) where id = v_o.id;
  else
    update public.notification_outbox
       set status = 'pending', last_error = left(coalesce(p_error, 'failed'), 300),
           next_attempt_at = p_now + make_interval(mins => (array[1, 5, 15, 60, 240])[least(v_o.attempts, 5)])
     where id = v_o.id;
  end if;
end;
$$;
revoke all on function public.sweep_alerts(timestamptz), public.claim_notifications(integer, timestamptz), public.complete_notification(uuid, boolean, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.sweep_alerts(timestamptz), public.claim_notifications(integer, timestamptz), public.complete_notification(uuid, boolean, text, timestamptz) to service_role;
