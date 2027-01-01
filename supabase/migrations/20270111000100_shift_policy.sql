-- Shift policy completion (P0, commercial launch programme). Additive; every existing facility keeps exactly the behaviour it has today.
--
--  1. New facilities (created by the product: sign-up, "add a facility", operator-created clients) start on END-OF-SHIFT returns with
--     editable AM 07:00-15:15, PM 15:00-23:15 and Night 23:00-07:15 shifts, a 15-minute early-collection allowance, no extra grace,
--     and out-of-shift collection BLOCKED. Existing facilities are untouched. Direct inserts (tests, imports) keep the old column defaults.
--  2. Early collection: staff may collect up to `early_collect_minutes` before a shift starts and be assigned that shift (it also
--     appears as a choice during the overlap). Nobody can pick an arbitrary future shift.
--  3. The silent "N hours" fallback when no shift is running is now an explicit, audited per-facility policy:
--       'block'        collecting is refused with a plain message ("No shift is running right now...")
--       'fixed_hours'  the facility has chosen to use the fixed number of hours when no shift covers the moment
--     Existing end-of-shift facilities are set to 'fixed_hours' so nothing changes for them, and managers can now see and change it.
--  4. When the end-of-shift rule is chosen, the fixed number of hours is no longer required (it is kept as the fallback value).
--  5. Returns always work (they never compute a due time). Deadlines are stored once at collection and every report reads that value.

alter table public.facilities add column early_collect_minutes integer not null default 0 check (early_collect_minutes between 0 and 60);
alter table public.facilities add column out_of_shift_policy text not null default 'fixed_hours' check (out_of_shift_policy in ('block', 'fixed_hours'));

-- ---------------------------------------------------------------- defaults for facilities the product creates from now on
create function public._apply_new_facility_defaults(p_facility uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update public.facilities set due_rule = 'end_of_shift', early_collect_minutes = 15, out_of_shift_policy = 'block', grace_minutes = 0
   where id = p_facility;
  insert into public.shifts (org_id, facility_id, name, starts_at, ends_at)
  select f.org_id, f.id, v.n, v.s::time, v.e::time
    from public.facilities f, (values ('AM', '07:00', '15:15'), ('PM', '15:00', '23:15'), ('Night', '23:00', '07:15')) as v (n, s, e)
   where f.id = p_facility and not exists (select 1 from public.shifts x where x.facility_id = f.id);
end;
$$;
revoke all on function public._apply_new_facility_defaults(uuid) from public, anon, authenticated, service_role;

-- Sign-up: wrap the current function (it already refuses while sign-ups are paused).
alter function public.create_organization_with_facility(text, text, text, integer, text, text) rename to _create_organization_with_facility_pre_shifts;
create function public.create_organization_with_facility(
  p_org_name text, p_facility_name text, p_timezone text default 'Australia/Melbourne', p_overdue_hours integer default 12,
  p_plan text default 'starter', p_interval text default 'monthly'
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r jsonb;
begin
  r := public._create_organization_with_facility_pre_shifts(p_org_name, p_facility_name, p_timezone, p_overdue_hours, p_plan, p_interval);
  perform public._apply_new_facility_defaults((r->>'facility_id')::uuid);
  return r;
end;
$$;
revoke all on function public.create_organization_with_facility(text, text, text, integer, text, text), public._create_organization_with_facility_pre_shifts(text, text, text, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_organization_with_facility(text, text, text, integer, text, text) to authenticated;

-- "Add a facility".
alter function public.create_facility(uuid, text, text) rename to _create_facility_pre_shifts;
create function public.create_facility(p_org uuid, p_name text, p_timezone text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  v_id := public._create_facility_pre_shifts(p_org, p_name, p_timezone);
  perform public._apply_new_facility_defaults(v_id);
  return v_id;
end;
$$;
revoke all on function public.create_facility(uuid, text, text), public._create_facility_pre_shifts(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_facility(uuid, text, text) to authenticated;

-- Operator-created clients.
alter function public.platform_create_client(text, text, text, text) rename to _platform_create_client_pre_shifts;
create function public.platform_create_client(p_org_name text, p_facility_name text, p_timezone text, p_admin_email text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r jsonb;
begin
  r := public._platform_create_client_pre_shifts(p_org_name, p_facility_name, p_timezone, p_admin_email);
  perform public._apply_new_facility_defaults((r->>'facility_id')::uuid);
  return r;
end;
$$;
revoke all on function public.platform_create_client(text, text, text, text), public._platform_create_client_pre_shifts(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.platform_create_client(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------- which shift, with the early-collection allowance
create or replace function public._resolve_shift(p_facility uuid, p_at timestamptz, p_choice text)
returns table (shift_name text, due_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_name text := nullif(btrim(split_part(coalesce(p_choice, ''), '|', 1)), '');
  v_double boolean := split_part(coalesce(p_choice, ''), '|', 2) = 'double';
  v_early interval := make_interval(mins => coalesce((select f.early_collect_minutes from public.facilities f where f.id = p_facility), 0));
  r record;
  v_next timestamptz;
begin
  -- the chosen shift, if it is running now
  select i.* into r from public._shift_instances(p_facility, p_at) i
   where i.starts_at <= p_at and p_at < i.ends_at and (v_name is null or i.name = v_name)
   order by i.starts_at desc limit 1;
  -- the chosen shift, if it starts within the early-collection allowance (never a shift further ahead)
  if r.name is null and v_name is not null and v_early > interval '0' then
    select i.* into r from public._shift_instances(p_facility, p_at) i
     where i.name = v_name and i.starts_at > p_at and i.starts_at <= p_at + v_early order by i.starts_at limit 1;
  end if;
  -- the chosen shift is not available: fall back to the default choice (the shift that started most recently)
  if r.name is null and v_name is not null then
    v_double := false;
    select i.* into r from public._shift_instances(p_facility, p_at) i
     where i.starts_at <= p_at and p_at < i.ends_at order by i.starts_at desc limit 1;
  end if;
  -- nothing is running: the next shift, when it starts within the allowance
  if r.name is null and v_early > interval '0' then
    v_double := false;
    select i.* into r from public._shift_instances(p_facility, p_at) i
     where i.starts_at > p_at and i.starts_at <= p_at + v_early order by i.starts_at limit 1;
  end if;
  if r.name is null then return; end if;
  if v_double then
    select i.ends_at into v_next from public._shift_instances(p_facility, p_at) i
     where i.starts_at > r.starts_at and i.name <> r.name order by i.starts_at limit 1;
    if v_next is not null then return query select r.name, v_next; return; end if;
  end if;
  return query select r.name, r.ends_at;
end;
$$;
revoke all on function public._resolve_shift(uuid, timestamptz, text) from public, anon, authenticated, service_role;

-- The shifts a person may choose from right now: the ones running, plus the one about to start inside the allowance.
create or replace function public._shift_options(p_facility uuid, p_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v jsonb;
  v_early interval := make_interval(mins => coalesce((select f.early_collect_minutes from public.facilities f where f.id = p_facility), 0));
begin
  if not exists (select 1 from public.facilities f where f.id = p_facility and f.due_rule = 'end_of_shift') then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'ends_at', i.ends_at, 'starts_at', i.starts_at, 'starting_soon', i.starts_at > p_at,
           'double_until', (select n.ends_at from public._shift_instances(p_facility, p_at) n where n.starts_at > i.starts_at and n.name <> i.name order by n.starts_at limit 1))
           order by (i.starts_at > p_at), i.starts_at desc), '[]'::jsonb)
    into v from public._shift_instances(p_facility, p_at) i
   where (i.starts_at <= p_at and p_at < i.ends_at) or (i.starts_at > p_at and i.starts_at <= p_at + v_early);
  return case when jsonb_array_length(v) > 1 then v else '[]'::jsonb end;
end;
$$;
revoke all on function public._shift_options(uuid, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- no silent fixed-hours fallback
create or replace function public._compute_due_at(p_facility uuid, p_at timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_f public.facilities;
  v_due timestamptz;
begin
  select * into v_f from public.facilities where id = p_facility;
  if v_f.id is null then return null; end if;
  if v_f.due_rule = 'end_of_shift' then
    select r.due_at into v_due from public._resolve_shift(p_facility, p_at, current_setting('assettap.shift_choice', true)) r;
    if v_due is not null then return v_due; end if;
    if v_f.out_of_shift_policy = 'block' then
      raise exception 'No shift is running right now' using errcode = 'AT101';
    end if;
    -- 'fixed_hours' is an explicit choice by the facility's managers (visible in Settings and in the audit log)
  end if;
  return p_at + make_interval(hours => v_f.overdue_hours);
end;
$$;
revoke all on function public._compute_due_at(uuid, timestamptz) from public, anon, authenticated, service_role;

-- A refused collection is a plain message to staff, not a generic error. Nothing is recorded (the sub-transaction is rolled back).
alter function public._perform_asset_action_shift(text, text, text, text, text, text, uuid, uuid, text, text) rename to _perform_asset_action_shift_impl;
create function public._perform_asset_action_shift(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text, p_kiosk_id uuid, p_asset_id uuid, p_note text, p_to_ref text
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
begin
  return public._perform_asset_action_shift_impl(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
exception when sqlstate 'AT101' then
  return public._fail('no_shift_running', 'No shift is running right now, so this can''t be collected yet. Please ask your manager.');
end;
$$;
revoke all on function public._perform_asset_action_shift(text, text, text, text, text, text, uuid, uuid, text, text),
  public._perform_asset_action_shift_impl(text, text, text, text, text, text, uuid, uuid, text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- managers: hours are optional with end-of-shift, and the policy is explicit
create or replace function public.set_facility_rules(p_facility_id uuid, p_due_rule text, p_hours integer, p_grace_minutes integer, p_shifts jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_s jsonb;
  v_start time;
  v_end time;
  v_names text[] := '{}';
  v_name text;
  v_hours integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_due_rule is null or p_due_rule not in ('hours', 'end_of_shift') then raise exception 'Unknown due rule'; end if;
  -- With the end-of-shift rule the number of hours is optional (the saved value is kept); with fixed hours it is required.
  v_hours := coalesce(p_hours, case when p_due_rule = 'end_of_shift' then v_fac.overdue_hours end);
  if v_hours is null or v_hours not between 1 and 720 then raise exception 'Hours must be between 1 and 720'; end if;
  if p_grace_minutes is null or p_grace_minutes not between 0 and 1440 then raise exception 'Grace must be between 0 and 1440 minutes'; end if;
  if jsonb_typeof(p_shifts) <> 'array' or jsonb_array_length(p_shifts) > 6 then raise exception 'Use at most 6 shifts'; end if;
  if p_due_rule = 'end_of_shift' and jsonb_array_length(p_shifts) = 0 then raise exception 'Add at least one shift to use end-of-shift due times'; end if;

  create temporary table _new_shifts (name text, starts_at time, ends_at time) on commit drop;
  for v_s in select * from jsonb_array_elements(p_shifts) loop
    v_name := trim(coalesce(v_s->>'name', ''));
    if char_length(v_name) not between 1 and 40 then raise exception 'Each shift needs a name of up to 40 characters'; end if;
    if position('|' in v_name) > 0 then raise exception 'Shift names cannot contain |'; end if;
    if lower(v_name) = any (v_names) then raise exception 'Shift names must be different'; end if;
    v_names := v_names || lower(v_name);
    begin
      v_start := (v_s->>'start')::time; v_end := (v_s->>'end')::time;
    exception when others then raise exception 'Shift times must look like 07:00'; end;
    if v_start is null or v_end is null or v_start = v_end then raise exception 'A shift must start and end at different times'; end if;
    insert into _new_shifts values (v_name, v_start, v_end);
  end loop;

  create temporary table _minutes on commit drop as
    select m, s.name from generate_series(0, 1439) m
      join _new_shifts s on (case when s.starts_at < s.ends_at
                                  then m >= extract(hour from s.starts_at) * 60 + extract(minute from s.starts_at) and m < extract(hour from s.ends_at) * 60 + extract(minute from s.ends_at)
                                  else m >= extract(hour from s.starts_at) * 60 + extract(minute from s.starts_at) or m < extract(hour from s.ends_at) * 60 + extract(minute from s.ends_at) end);
  if exists (select 1 from _minutes group by m having count(*) > 2) then
    raise exception 'At most two shifts can overlap at the same time';
  end if;
  if exists (select 1 from _minutes a join _minutes b on a.m = b.m and a.name < b.name group by a.name, b.name having count(*) > 120) then
    raise exception 'Two shifts can overlap by at most 2 hours (a handover)';
  end if;

  delete from public.shifts where facility_id = v_fac.id;
  insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) select v_fac.org_id, v_fac.id, name, starts_at, ends_at from _new_shifts;
  update public.facilities set due_rule = p_due_rule, overdue_hours = v_hours, grace_minutes = p_grace_minutes where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'facility_rules_changed', v_fac.id,
    p_due_rule || ', ' || v_hours || ' h, grace ' || p_grace_minutes || ' min, ' || jsonb_array_length(p_shifts) || ' shifts');
end;
$$;
revoke all on function public.set_facility_rules(uuid, text, integer, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_facility_rules(uuid, text, integer, integer, jsonb) to authenticated;

-- The two explicit settings that used to be silent. Audited (same audit action as the other shift rules).
create function public.set_facility_shift_policy(p_facility_id uuid, p_early_minutes integer, p_out_of_shift_policy text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_early_minutes is null or p_early_minutes not between 0 and 60 then raise exception 'Early collection must be between 0 and 60 minutes'; end if;
  if p_out_of_shift_policy is null or p_out_of_shift_policy not in ('block', 'fixed_hours') then raise exception 'Unknown out-of-shift rule'; end if;
  update public.facilities set early_collect_minutes = p_early_minutes, out_of_shift_policy = p_out_of_shift_policy where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'facility_rules_changed', v_fac.id,
    'early collection ' || p_early_minutes || ' min, outside shifts: ' || p_out_of_shift_policy);
end;
$$;
revoke all on function public.set_facility_shift_policy(uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.set_facility_shift_policy(uuid, integer, text) to authenticated;
