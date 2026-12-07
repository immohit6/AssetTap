-- Plan gating for the Stage 5 to 8 features (D-074). Each feature is added to the catalogue and put on EVERY existing plan, so nothing changes
-- for any customer until the owner unticks it in the plan builder (/platform/plans). The database then enforces the plan: a locked manager action
-- is refused with "X is not included in your Y plan" (hint upgrade_required). Never gated, whatever the plan: collecting and returning, releasing an
-- item from quarantine, pausing a task schedule, clearing a warranty date, changing a plan back to "inspection". Pilot facilities keep everything.
-- Existing functions are wrapped, not rewritten: the original is renamed to _<name>_impl (closed to every role) and a thin function with the
-- same name and signature checks the plan and then calls it, so the original rules, audit and locking are untouched.

insert into public.features (key, name, description, release_status, sort_order, category, state) values
  ('recurring_tasks', 'Recurring tasks', 'Cleaning and checking jobs that repeat on a schedule, done on the tablet or by QR label', 'enabled', 20, 'Compliance', 'available'),
  ('quarantine', 'Quarantine and approved return to service', 'Lock an item out of use until a manager approves its return', 'enabled', 21, 'Compliance', 'available'),
  ('service_calibration', 'Service, calibration and warranty', 'Service and calibration plans and warranty end dates for items', 'enabled', 22, 'Compliance', 'available'),
  ('operations_report', 'Operations report', 'Inspections, tasks, quarantine and repair counts for a facility, with CSV download', 'enabled', 23, 'Insights', 'available'),
  ('all_facilities_report', 'All facilities report', 'The operations report for every facility side by side, for owners and administrators', 'enabled', 24, 'Insights', 'available');
insert into public.feature_dependencies (feature_key, requires_key) values ('all_facilities_report', 'operations_report');
insert into public.plan_features (plan_key, feature_key)
  select p.key, f.key from public.plans p cross join public.features f
  where f.key in ('recurring_tasks', 'quarantine', 'service_calibration', 'operations_report', 'all_facilities_report')
    and p.key in ('starter', 'professional', 'business', 'enterprise', 'pilot')
  on conflict do nothing;

-- Same check as _require_feature, but first proves the caller belongs to the facility's organisation, so a stranger learns nothing about another plan.
create function public._gate_feature(p_facility uuid, p_feature text) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  if v_org is null or v_org not in (select public.my_orgs()) then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_feature(p_facility, p_feature);
end;
$$;
revoke all on function public._gate_feature(uuid, text) from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ manager actions
alter function public.create_task_schedule(uuid, text, uuid, text, text, time, time, integer[]) rename to _create_task_schedule_impl;
revoke all on function public._create_task_schedule_impl(uuid, text, uuid, text, text, time, time, integer[]) from public, anon, authenticated, service_role;
create function public.create_task_schedule(p_facility_id uuid, p_title text, p_template uuid, p_mode text, p_shift_name text, p_start time, p_due time, p_days integer[]) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public._gate_feature(p_facility_id, 'recurring_tasks');
  return public._create_task_schedule_impl(p_facility_id, p_title, p_template, p_mode, p_shift_name, p_start, p_due, p_days);
end;
$$;

alter function public.place_asset_hold(uuid, text, text, boolean) rename to _place_asset_hold_impl;
revoke all on function public._place_asset_hold_impl(uuid, text, text, boolean) from public, anon, authenticated, service_role;
create function public.place_asset_hold(p_asset_id uuid, p_severity text, p_reason text, p_create_job boolean default true) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac uuid;
begin
  select facility_id into v_fac from public.assets where id = p_asset_id;
  if v_fac is not null then perform public._gate_feature(v_fac, 'quarantine'); end if;
  return public._place_asset_hold_impl(p_asset_id, p_severity, p_reason, p_create_job);
end;
$$;

alter function public.set_maintenance_plan_type(uuid, text) rename to _set_maintenance_plan_type_impl;
revoke all on function public._set_maintenance_plan_type_impl(uuid, text) from public, anon, authenticated, service_role;
create function public.set_maintenance_plan_type(p_plan_id uuid, p_type text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac uuid;
begin
  select facility_id into v_fac from public.maintenance_plans where id = p_plan_id;
  if v_fac is not null and p_type is distinct from 'inspection' then perform public._gate_feature(v_fac, 'service_calibration'); end if;
  perform public._set_maintenance_plan_type_impl(p_plan_id, p_type);
end;
$$;

alter function public.set_asset_warranty(uuid, date) rename to _set_asset_warranty_impl;
revoke all on function public._set_asset_warranty_impl(uuid, date) from public, anon, authenticated, service_role;
create function public.set_asset_warranty(p_asset_id uuid, p_expires date) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac uuid;
begin
  select facility_id into v_fac from public.assets where id = p_asset_id;
  if v_fac is not null and p_expires is not null then perform public._gate_feature(v_fac, 'service_calibration'); end if;
  perform public._set_asset_warranty_impl(p_asset_id, p_expires);
end;
$$;

alter function public.operations_report(uuid, timestamptz, timestamptz) rename to _operations_report_impl;
revoke all on function public._operations_report_impl(uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;
create function public.operations_report(p_facility_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._gate_feature(p_facility_id, 'operations_report');
  return public._operations_report_impl(p_facility_id, p_from, p_to);
end;
$$;

-- All facilities: the organisation needs the feature on at least one facility; facilities whose plan lacks the operations report are left out.
create or replace function public.org_operations_totals(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_out jsonb := '[]'::jsonb; f record; v_first uuid;
begin
  perform public._require_permission(p_org, null, 'view');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 399 then raise exception 'Choose a date range of up to 400 days'; end if;
  select id into v_first from public.facilities where org_id = p_org and archived_at is null order by created_at, id limit 1;
  if v_first is not null and not exists (select 1 from public.facilities x where x.org_id = p_org and x.archived_at is null and public._facility_has_feature(x.id, 'all_facilities_report')) then
    perform public._require_feature(v_first, 'all_facilities_report');
  end if;
  for f in select id, name, timezone from public.facilities where org_id = p_org and archived_at is null order by name, id loop
    continue when not public._facility_has_feature(f.id, 'operations_report');
    v_out := v_out || jsonb_build_array(jsonb_build_object('facility_id', f.id, 'name', f.name,
      'report', public._operations_report_impl(f.id, (p_from::timestamp) at time zone f.timezone, ((p_to + 1)::timestamp) at time zone f.timezone)));
  end loop;
  return v_out;
end;
$$;

-- ------------------------------------------------------------------ staff side (service role only): a locked site simply has no tasks
alter function public.task_list_open(text, uuid) rename to _task_list_open_impl;
revoke all on function public._task_list_open_impl(text, uuid) from public, anon, authenticated, service_role;
create function public.task_list_open(p_qr_token text, p_kiosk_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_fac uuid := public._task_place(p_qr_token, p_kiosk_id);
begin
  if v_fac is not null and not public._facility_has_feature(v_fac, 'recurring_tasks') then return jsonb_build_object('ok', true, 'tasks', '[]'::jsonb); end if;
  return public._task_list_open_impl(p_qr_token, p_kiosk_id);
end;
$$;

alter function public.task_act(text, uuid, text, text, text, uuid, text, jsonb, text) rename to _task_act_impl;
revoke all on function public._task_act_impl(text, uuid, text, text, text, uuid, text, jsonb, text) from public, anon, authenticated, service_role;
create function public.task_act(p_qr_token text, p_kiosk_id uuid, p_employee_ref text, p_pin_hash text, p_source_key text,
                                p_occurrence_id uuid, p_action text, p_answers jsonb default '{}'::jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare v_fac uuid := public._task_place(p_qr_token, p_kiosk_id);
begin
  if v_fac is not null and not public._facility_has_feature(v_fac, 'recurring_tasks') then
    return public._fail('feature_locked', 'Tasks are not switched on for this site. Ask a manager.');
  end if;
  return public._task_act_impl(p_qr_token, p_kiosk_id, p_employee_ref, p_pin_hash, p_source_key, p_occurrence_id, p_action, p_answers, p_note);
end;
$$;

-- The two scheduled jobs skip facilities whose plan no longer includes recurring tasks (no new tasks, no missed-task alerts).
create or replace function public.generate_task_occurrences(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_created integer; v_missed integer;
begin
  with cand as (
    select s.org_id, s.facility_id, s.id as schedule_id, s.created_at as sched_created,
           case when s.mode = 'shift' then 'shift:' || s.shift_name || ':' || to_char((i.starts_at at time zone f.timezone)::date, 'YYYY-MM-DD')
                else 'time:' || to_char(d.day, 'YYYY-MM-DD') end as okey,
           case when s.mode = 'shift' then i.starts_at else (d.day + s.start_time) at time zone f.timezone end as starts_at,
           case when s.mode = 'shift' then i.ends_at
                else ((d.day + case when s.due_time <= s.start_time then 1 else 0 end) + s.due_time) at time zone f.timezone end as due_at,
           case when s.mode = 'shift' then extract(isodow from (i.starts_at at time zone f.timezone)::date)::int else extract(isodow from d.day)::int end as dow,
           s.days_of_week
      from public.task_schedules s
      join public.facilities f on f.id = s.facility_id
      left join lateral public._shift_instances(s.facility_id, p_now) i on s.mode = 'shift' and i.name = s.shift_name
      left join lateral (select ((p_now at time zone f.timezone)::date + o) as day from generate_series(-1, 1) o) d on s.mode = 'time'
     where s.active and public._facility_has_feature(s.facility_id, 'recurring_tasks') and ((s.mode = 'shift' and i.name is not null) or (s.mode = 'time' and d.day is not null))
  ), ins as (
    insert into public.task_occurrences (org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at)
    select c.org_id, c.facility_id, c.schedule_id, c.okey, c.starts_at, c.due_at from cand c
     where c.dow = any (c.days_of_week) and c.starts_at <= p_now + interval '12 hours' and c.due_at > p_now and c.due_at > c.sched_created
    on conflict (schedule_id, occurrence_key) do nothing
    returning id, org_id, facility_id
  ), ev as (
    insert into public.task_events (org_id, facility_id, occurrence_id, kind) select org_id, facility_id, id, 'created' from ins returning 1
  )
  select count(*) into v_created from ins;

  with m as (
    update public.task_occurrences set status = 'missed', status_changed_at = p_now
     where status = 'open' and due_at <= p_now
    returning id, org_id, facility_id
  ), ev as (
    insert into public.task_events (org_id, facility_id, occurrence_id, kind) select org_id, facility_id, id, 'missed' from m returning 1
  )
  select count(*) into v_missed from m;
  return jsonb_build_object('created', v_created, 'missed', v_missed);
end;
$$;

create or replace function public.task_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record; v_n integer; v_rem integer := 0; v_missed integer := 0; v_esc integer := 0;
begin
  for r in
    select o.id as occ_id, o.org_id, o.facility_id, o.due_at, o.status, o.starts_at, o.claimed_by, o.claim_expires_at, s.title, s.remind_minutes, s.alert_missed,
           f.name as facility_name, f.timezone, f.escalate_after_minutes
      from public.task_occurrences o
      join public.task_schedules s on s.id = o.schedule_id
      join public.facilities f on f.id = o.facility_id
     where f.alerts_enabled and f.archived_at is null and public._facility_has_feature(f.id, 'recurring_tasks') and o.status in ('open', 'missed')
       and o.due_at > p_now - interval '24 hours' and o.starts_at <= p_now
       and (s.remind_minutes is not null or s.alert_missed)
  loop
    if r.remind_minutes is not null and r.status = 'open' and p_now < r.due_at and p_now >= r.due_at - make_interval(mins => r.remind_minutes)
       and (r.claimed_by is null or r.claim_expires_at <= p_now) then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'task_reminder', 'task-reminder:' || r.occ_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('task_title', r.title, 'facility_name', r.facility_name, 'timezone', r.timezone, 'due_at', r.due_at), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'task', false) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_rem := v_rem + v_n;
    end if;
    if r.alert_missed and p_now >= r.due_at then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'task_missed', 'task-missed:' || r.occ_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('task_title', r.title, 'facility_name', r.facility_name, 'timezone', r.timezone, 'due_at', r.due_at,
                                  'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'task', false) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_missed := v_missed + v_n;
      if p_now >= r.due_at + make_interval(mins => r.escalate_after_minutes) then
        insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
          select r.org_id, r.facility_id, 'task_escalation', 'task-escalation:' || r.occ_id, x.rcpt_user_id, x.rcpt_email,
                 jsonb_build_object('task_title', r.title, 'facility_name', r.facility_name, 'timezone', r.timezone, 'due_at', r.due_at,
                                    'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
            from public._alert_recipients(r.org_id, r.facility_id, 'task', true) x
          on conflict (dedupe_key, recipient_user_id) do nothing;
        get diagnostics v_n = row_count; v_esc := v_esc + v_n;
      end if;
    end if;
  end loop;
  return jsonb_build_object('reminders', v_rem, 'missed', v_missed, 'escalations', v_esc);
end;
$$;

-- ------------------------------------------------------------------ owner console: give one facility a feature (or extra items) for a while
-- These wrap the existing grant functions and add what a console action needs: a fresh authenticator code and a written reason.
create function public.platform_grant_access(p_facility uuid, p_kind text, p_feature text, p_amount integer, p_reason text, p_expires_at timestamptz) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  return public.platform_add_grant(p_facility, p_kind, p_feature, p_amount, p_reason, p_expires_at);
end;
$$;

create function public.platform_revoke_grant(p_grant uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  perform public.platform_end_grant(p_grant);
end;
$$;

create function public.platform_grants_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x.expires_at) from (
    select g.id, o.name as org_name, f.name as facility_name, g.kind, g.feature_key, ft.name as feature_name, g.amount, g.reason, g.created_at, g.expires_at
      from public.entitlement_grants g join public.organizations o on o.id = g.org_id join public.facilities f on f.id = g.facility_id
      left join public.features ft on ft.key = g.feature_key
     where g.revoked_at is null and g.expires_at > now() order by g.expires_at limit 200) x), '[]'::jsonb);
end;
$$;

create function public.platform_facility_options() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x.org_name, x.facility_name) from (
    select f.id as facility_id, f.name as facility_name, o.name as org_name, pl.name as plan_name
      from public.facilities f join public.organizations o on o.id = f.org_id, lateral public._facility_plan(f.id) pl
     where f.archived_at is null order by o.name, f.name limit 500) x), '[]'::jsonb);
end;
$$;

grant execute on function
  public.create_task_schedule(uuid, text, uuid, text, text, time, time, integer[]), public.place_asset_hold(uuid, text, text, boolean),
  public.set_maintenance_plan_type(uuid, text), public.set_asset_warranty(uuid, date), public.operations_report(uuid, timestamptz, timestamptz),
  public.org_operations_totals(uuid, date, date), public.platform_grant_access(uuid, text, text, integer, text, timestamptz),
  public.platform_revoke_grant(uuid), public.platform_grants_list(), public.platform_facility_options() to authenticated;
revoke all on function
  public.create_task_schedule(uuid, text, uuid, text, text, time, time, integer[]), public.place_asset_hold(uuid, text, text, boolean),
  public.set_maintenance_plan_type(uuid, text), public.set_asset_warranty(uuid, date), public.operations_report(uuid, timestamptz, timestamptz),
  public.org_operations_totals(uuid, date, date), public.platform_grant_access(uuid, text, text, integer, text, timestamptz),
  public.platform_revoke_grant(uuid), public.platform_grants_list(), public.platform_facility_options() from public, anon;
grant execute on function public.task_list_open(text, uuid), public.task_act(text, uuid, text, text, text, uuid, text, jsonb, text) to service_role;
revoke all on function public.task_list_open(text, uuid), public.task_act(text, uuid, text, text, text, uuid, text, jsonb, text) from public, anon, authenticated;
