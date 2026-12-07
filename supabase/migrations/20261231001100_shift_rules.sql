-- Shift-based return rules (new features brief, feature 7).
--  * Shifts may now overlap for a handover (at most two shifts at any minute, at most 2 hours of overlap per pair).
--  * The due time is the end of the person's ASSIGNED shift. During an overlap the person may choose their shift
--    (or a double shift); without a choice the incoming shift (the one that started most recently) is assumed.
--  * Because a shift's end includes its handover overlap, equipment held by the outgoing shift is not flagged
--    overdue during the handover.
--  * Every holding records the shift it belongs to (by name) so the handover dashboard can group by shift.
--  * Managers can extend a holding's due time (audited).
-- Additive only. Existing holdings keep their due times.

alter table public.custody add column shift_name text check (shift_name is null or char_length(shift_name) between 1 and 40);
alter table public.custody add column due_extended_at timestamptz;
create index custody_open_shift on public.custody (facility_id, shift_name) where returned_at is null;

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived',
  'job_created', 'job_assigned', 'job_cancelled', 'client_created',
  'badge_registered', 'badge_removed', 'badge_signin_changed',
  'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted', 'guest_equipment_changed',
  'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed', 'dock_created',
  'allocation_changed', 'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed',
  'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved',
  'dock_controller_registered', 'dock_controller_revoked', 'telemetry_settings_changed', 'emergency_custody',
  -- new features brief
  'due_extended', 'handover_settings_changed', 'handover_confirmed', 'handover_escalated',
  'plan_change_requested', 'plan_changed', 'assets_plan_selection', 'asset_plan_return', 'staff_designations_imported'));

-- The concrete occurrences of each shift around a moment (yesterday, today, tomorrow, in local time), as timestamps.
create function public._shift_instances(p_facility uuid, p_at timestamptz)
returns table (name text, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.name,
         ((d.day + s.starts_at) at time zone f.timezone),
         (((d.day + case when s.ends_at <= s.starts_at then 1 else 0 end) + s.ends_at) at time zone f.timezone)
    from public.facilities f
    join public.shifts s on s.facility_id = f.id
    cross join lateral (select ((p_at at time zone f.timezone)::date + o) as day from generate_series(-1, 1) o) d
   where f.id = p_facility;
$$;
revoke all on function public._shift_instances(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Which shift does a holding started at p_at belong to, and when is it due?
-- p_choice: a shift name, optionally followed by '|double'. Ignored unless that shift is running at p_at.
create function public._resolve_shift(p_facility uuid, p_at timestamptz, p_choice text)
returns table (shift_name text, due_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_name text := nullif(btrim(split_part(coalesce(p_choice, ''), '|', 1)), '');
  v_double boolean := split_part(coalesce(p_choice, ''), '|', 2) = 'double';
  r record;
  v_next timestamptz;
begin
  select i.* into r from public._shift_instances(p_facility, p_at) i
   where i.starts_at <= p_at and p_at < i.ends_at and (v_name is null or i.name = v_name)
   order by i.starts_at desc limit 1;
  if r.name is null and v_name is not null then      -- the chosen shift isn't running: fall back to the default choice
    v_double := false;
    select i.* into r from public._shift_instances(p_facility, p_at) i
     where i.starts_at <= p_at and p_at < i.ends_at order by i.starts_at desc limit 1;
  end if;
  if r.name is null then return; end if;
  if v_double then
    -- a double shift: due at the end of the next shift that starts after this one
    select i.ends_at into v_next from public._shift_instances(p_facility, p_at) i
     where i.starts_at > r.starts_at and i.name <> r.name order by i.starts_at limit 1;
    if v_next is not null then return query select r.name, v_next; return; end if;
  end if;
  return query select r.name, r.ends_at;
end;
$$;
revoke all on function public._resolve_shift(uuid, timestamptz, text) from public, anon, authenticated, service_role;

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
  end if;
  return p_at + make_interval(hours => v_f.overdue_hours);
end;
$$;
revoke all on function public._compute_due_at(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Every new holding records its shift; under the end-of-shift rule its due time follows the assigned shift.
create function public._custody_shift() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record;
begin
  select * into r from public._resolve_shift(new.facility_id, new.checked_out_at, current_setting('assettap.shift_choice', true));
  if r.shift_name is not null then
    new.shift_name := r.shift_name;
    if exists (select 1 from public.facilities f where f.id = new.facility_id and f.due_rule = 'end_of_shift') then
      new.due_at := r.due_at;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public._custody_shift() from public, anon, authenticated, service_role;
create trigger custody_shift before insert on public.custody for each row execute function public._custody_shift();

-- Shifts that are running right now at a facility, for the staff "which shift are you on?" question.
-- Only returned when there is an actual choice to make (an overlap) under the end-of-shift rule.
create function public._shift_options(p_facility uuid, p_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not exists (select 1 from public.facilities f where f.id = p_facility and f.due_rule = 'end_of_shift') then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'ends_at', i.ends_at,
           'double_until', (select n.ends_at from public._shift_instances(p_facility, p_at) n where n.starts_at > i.starts_at and n.name <> i.name order by n.starts_at limit 1))
           order by i.starts_at desc), '[]'::jsonb)
    into v from public._shift_instances(p_facility, p_at) i where i.starts_at <= p_at and p_at < i.ends_at;
  return case when jsonb_array_length(v) > 1 then v else '[]'::jsonb end;
end;
$$;
revoke all on function public._shift_options(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Shifts may overlap for a handover: at most two shifts at any minute and at most 2 hours of overlap per pair.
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
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_due_rule is null or p_due_rule not in ('hours', 'end_of_shift') then raise exception 'Unknown due rule'; end if;
  if p_hours is null or p_hours not between 1 and 720 then raise exception 'Hours must be between 1 and 720'; end if;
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
  update public.facilities set due_rule = p_due_rule, overdue_hours = p_hours, grace_minutes = p_grace_minutes where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'facility_rules_changed', v_fac.id,
    p_due_rule || ', ' || p_hours || ' h, grace ' || p_grace_minutes || ' min, ' || jsonb_array_length(p_shifts) || ' shifts');
end;
$$;
revoke all on function public.set_facility_rules(uuid, text, integer, integer, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_facility_rules(uuid, text, integer, integer, jsonb) to authenticated;

-- A manager gives someone more time: the holding is due at p_until instead (must be later than now, within 7 days).
create function public.extend_due(p_asset uuid, p_until timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  c public.custody;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null then raise exception 'Item not found'; end if;
  perform public._require_permission(a.org_id, a.facility_id, 'manage_assets');
  if p_until is null or p_until <= now() or p_until > now() + interval '7 days' then raise exception 'Choose a time in the next 7 days'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 200 then raise exception 'Give a short reason'; end if;
  select * into c from public.custody where asset_id = a.id and returned_at is null for update;
  if c.id is null then raise exception 'This item is not out at the moment'; end if;
  update public.custody set due_at = p_until, due_extended_at = now() where id = c.id;
  perform public._audit(a.org_id, a.facility_id, 'due_extended', a.id, left('until ' || to_char(p_until at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC: ' || btrim(p_reason), 300));
  return jsonb_build_object('ok', true, 'due_at', p_until);
end;
$$;
revoke all on function public.extend_due(uuid, timestamptz, text) from public, anon, authenticated, service_role;
grant execute on function public.extend_due(uuid, timestamptz, text) to authenticated;

-- Staff actions: the same function, plus the person's shift choice. A lookup during a handover overlap also
-- returns the shifts to choose from; a collect returns the due time.
alter function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text) rename to _perform_asset_action_shift;
revoke all on function public._perform_asset_action_shift(text, text, text, text, text, text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
create function public.perform_asset_action(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text default null, p_kiosk_id uuid default null, p_asset_id uuid default null, p_note text default null, p_to_ref text default null,
  p_shift_choice text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_res jsonb;
  v_asset public.assets;
  v_due timestamptz;
begin
  if p_shift_choice is not null and char_length(p_shift_choice) > 60 then p_shift_choice := null; end if;
  perform set_config('assettap.shift_choice', coalesce(p_shift_choice, ''), true);
  v_res := public._perform_asset_action_shift(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
  perform set_config('assettap.shift_choice', '', true);
  if coalesce((v_res->>'ok')::boolean, false) and p_action in ('lookup', 'collect') then
    select * into v_asset from public.assets a
     where a.id = coalesce(p_asset_id, (v_res->'asset'->>'id')::uuid)
        or (p_qr_token is not null and (a.qr_token = p_qr_token or a.short_code = upper(btrim(p_qr_token)))) limit 1;
    if p_action = 'lookup' then
      -- a label lookup on an available item, or a shared-tablet lookup (which lists everything available)
      if v_asset.id is not null and v_res->>'state' = 'available' then
        v_res := v_res || jsonb_build_object('shift_options', public._shift_options(v_asset.facility_id, now()));
      elsif v_asset.id is null and p_kiosk_id is not null then
        v_res := v_res || jsonb_build_object('shift_options', public._shift_options((select k.facility_id from public.kiosks k where k.id = p_kiosk_id), now()));
      end if;
    elsif v_asset.id is not null then
      select c.due_at into v_due from public.custody c where c.asset_id = v_asset.id and c.returned_at is null;
      v_res := v_res || jsonb_build_object('due_at', v_due);
    end if;
  end if;
  return v_res;
end;
$$;
revoke all on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text, text) to service_role;
