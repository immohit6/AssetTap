-- AssetTap Wave D / M3.1: shifts and due dates (additive).
-- A facility can define up to six shifts (overnight aware) and choose when equipment is due back: after N hours,
-- or at the end of the shift it was collected in. The due time is worked out once, when the item is collected,
-- in the facility's own time zone (daylight-saving safe), and stored on the custody row. Editing shifts later
-- never changes the due time of equipment that is already out. Overdue = past the due time plus a grace period.

alter table public.facilities add column due_rule text not null default 'hours' check (due_rule in ('hours', 'end_of_shift'));
alter table public.facilities add column grace_minutes integer not null default 0 check (grace_minutes between 0 and 1440);
alter table public.custody add column due_at timestamptz;
update public.custody c set due_at = c.checked_out_at + make_interval(hours => f.overdue_hours)
  from public.facilities f where f.id = c.facility_id and c.due_at is null;

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  name text not null check (char_length(name) between 1 and 40),
  starts_at time not null,
  ends_at time not null check (ends_at <> starts_at),     -- ends_at earlier than starts_at means the shift runs overnight
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (facility_id, name)
);
create index shifts_facility_fk on public.shifts (facility_id, org_id);
alter table public.shifts enable row level security;
create policy shifts_select on public.shifts for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
grant select on public.shifts to authenticated;

insert into public.role_permissions (role, permission) values
  ('owner', 'manage_shifts'), ('org_admin', 'manage_shifts'), ('facility_manager', 'manage_shifts');

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed'));

-- When is something collected at p_at due back? Local wall-clock times are converted with the facility's own time
-- zone, so shifts keep their local times across daylight-saving changes.
create function public._compute_due_at(p_facility uuid, p_at timestamptz) returns timestamptz
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_f public.facilities;
  v_local timestamp;
  v_day date;
  v_t time;
  v_end timestamptz;
begin
  select * into v_f from public.facilities where id = p_facility;
  if v_f.id is null then return null; end if;
  if v_f.due_rule = 'end_of_shift' then
    v_local := p_at at time zone v_f.timezone;
    v_day := v_local::date;
    v_t := v_local::time;
    select case
             when s.starts_at < s.ends_at then ((v_day + s.ends_at) at time zone v_f.timezone)
             when v_t >= s.starts_at then (((v_day + 1) + s.ends_at) at time zone v_f.timezone)   -- overnight, before midnight
             else ((v_day + s.ends_at) at time zone v_f.timezone)                                  -- overnight, after midnight
           end into v_end
      from public.shifts s
     where s.facility_id = p_facility
       and (case when s.starts_at < s.ends_at then v_t >= s.starts_at and v_t < s.ends_at
                 else v_t >= s.starts_at or v_t < s.ends_at end)
     order by s.starts_at
     limit 1;
    if v_end is not null then return v_end; end if;
  end if;
  return p_at + make_interval(hours => v_f.overdue_hours);     -- hours rule, or no shift covers this moment
end;
$$;
revoke all on function public._compute_due_at(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Overdue means past the due time plus the grace period (items collected before due times existed fall back to hours).
create function public.asset_display_status(
  p_status text, p_due_at timestamptz, p_checked_out_at timestamptz, p_overdue_hours integer, p_grace_minutes integer, p_now timestamptz default now()
) returns text
language sql stable
set search_path = pg_temp
as $$
  select case
    when p_status = 'checked_out' and p_checked_out_at is not null
         and p_now > coalesce(p_due_at, p_checked_out_at + make_interval(hours => p_overdue_hours)) + make_interval(mins => p_grace_minutes)
      then 'overdue'
    else p_status
  end;
$$;
revoke all on function public.asset_display_status(text, timestamptz, timestamptz, integer, integer, timestamptz) from public, anon;
grant execute on function public.asset_display_status(text, timestamptz, timestamptz, integer, integer, timestamptz) to authenticated;

create or replace view public.asset_board with (security_invoker = true) as
select
  a.id, a.org_id, a.facility_id, a.name, a.category, a.short_code, a.status,
  public.asset_display_status(a.status, c.due_at, c.checked_out_at, f.overdue_hours, f.grace_minutes) as display_status,
  c.staff_id as holder_id,
  s.display_name as holder_name,
  c.checked_out_at,
  to_char(c.checked_out_at at time zone f.timezone, 'DD Mon YYYY, HH24:MI') as checked_out_local,
  f.timezone,
  f.overdue_hours,
  c.due_at,
  to_char(c.due_at at time zone f.timezone, 'DD Mon YYYY, HH24:MI') as due_local
from public.assets a
join public.facilities f on f.id = a.facility_id
left join public.custody c on c.asset_id = a.id and c.returned_at is null
left join public.staff s on s.id = c.staff_id;

create or replace function public.perform_asset_action(
  p_action text,
  p_employee_ref text,
  p_pin_hash text,
  p_idempotency_key text,
  p_source_key text,
  p_qr_token text default null,
  p_kiosk_id uuid default null,
  p_asset_id uuid default null,
  p_note text default null
) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_kiosk public.kiosks;
  v_asset public.assets;
  v_fac public.facilities;
  v_staff public.staff;
  v_person public.people;
  v_open public.custody;
  v_existing public.asset_events;
  v_source text;
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
  v_blocked jsonb;
  v_state text;
  v_result jsonb;
  v_event_type text;
  v_constraint text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
  v_expected_type text;
begin
  if p_action is null or p_action not in ('lookup', 'collect', 'return', 'report_fault') then
    return public._fail('bad_request', 'Unknown action.');
  end if;
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if (p_qr_token is null) = (p_kiosk_id is null) then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if p_action <> 'lookup' and (p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128) then
    return public._fail('bad_request', 'Invalid request.');
  end if;

  if p_qr_token is not null then
    select * into v_asset from public.assets where qr_token = p_qr_token;
    if v_asset.id is null then
      return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
    end if;
    v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  else
    select * into v_kiosk from public.kiosks
      where id = p_kiosk_id and revoked_at is null and token_hash is not null;
    if v_kiosk.id is null then
      return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
    end if;
    v_source := 'kiosk:' || v_kiosk.id::text;
    if p_action <> 'lookup' then
      select * into v_asset from public.assets where id = p_asset_id and facility_id = v_kiosk.facility_id;
      if v_asset.id is null then return public._fail('bad_request', 'Item not found.'); end if;
    end if;
  end if;

  select * into v_fac from public.facilities
    where id = coalesce(v_asset.facility_id, v_kiosk.facility_id);

  -- Serialise attempts per source, then per ID (always in that order), so parallel guesses cannot slip past a counter
  -- and one slow person never holds up the rest of the facility.
  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  perform pg_advisory_xact_lock(hashtextextended('assettap:id:' || v_fac.id::text || ':' || v_emp, 0));
  v_now := clock_timestamp();

  if random() < 0.02 then
    delete from public.pin_attempts where id in (
      select id from public.pin_attempts where created_at < v_now - interval '30 days'
      order by id limit 500 for update skip locked);
  end if;

  v_blocked := public._signin_blocked(v_fac.id, v_source, v_emp, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and lower(p.employee_ref) = v_emp;
  if v_person.id is null or v_person.credential_state <> 'active' or v_person.pin_hash is distinct from p_pin_hash then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, false, v_emp);
    return public._fail('invalid_pin', 'That ID or PIN didn''t work. Check both and try again. If you haven''t set up a PIN yet, use "Set up my PIN".');
  end if;
  select * into v_staff from public.staff where person_id = v_person.id and facility_id = v_fac.id and active;
  insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, true, v_emp);

  if p_action = 'lookup' and p_kiosk_id is not null then
    return jsonb_build_object(
      'ok', true, 'action', 'lookup', 'staff_name', v_staff.display_name, 'facility_name', v_fac.name,
      'timezone', v_fac.timezone,
      'held', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
                                            'short_code', a.short_code, 'checked_out_at', c.checked_out_at)
                         order by c.checked_out_at)
        from public.custody c join public.assets a on a.id = c.asset_id
        where c.staff_id = v_staff.id and c.returned_at is null), '[]'::jsonb),
      'available', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
                                            'short_code', a.short_code) order by a.name)
        from public.assets a where a.facility_id = v_fac.id and a.status = 'available'), '[]'::jsonb));
  end if;

  if p_action = 'lookup' then
    select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
    v_state := case
      when v_asset.status = 'retired' then 'retired'
      when v_asset.status = 'faulty' then 'faulty'
      when v_asset.status = 'checked_out' and v_open.staff_id = v_staff.id then 'held_by_you'
      when v_asset.status = 'checked_out' then 'held_by_other'
      else 'available' end;
    return jsonb_build_object(
      'ok', true, 'action', 'lookup', 'staff_name', v_staff.display_name, 'state', v_state,
      'facility_name', v_fac.name, 'timezone', v_fac.timezone,
      'asset', jsonb_build_object('id', v_asset.id, 'name', v_asset.name, 'short_code', v_asset.short_code));
  end if;

  select * into v_asset from public.assets
    where id = v_asset.id and (p_qr_token is null or qr_token = p_qr_token) for update;
  if v_asset.id is null then
    return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
  end if;

  v_expected_type := case p_action when 'collect' then 'collected' when 'return' then 'returned' else 'fault_reported' end;
  select * into v_existing from public.asset_events
    where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id
       and v_existing.type = v_expected_type and v_existing.response is not null then
      return v_existing.response || jsonb_build_object('staff_name', v_staff.display_name);   -- the name is joined in at read time
    end if;
    return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
  end if;

  select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
  v_now := greatest(v_now, coalesce(v_open.checked_out_at, v_now));

  begin
    if p_action = 'collect' then
      if v_asset.status = 'retired' then
        return public._fail('retired', 'This item has been retired.');
      elsif v_asset.status = 'faulty' then
        return public._fail('faulty', 'This item is reported faulty and can''t be collected until a manager clears it.');
      elsif v_asset.status = 'checked_out' then
        if v_open.staff_id = v_staff.id then
          return public._fail('already_yours', 'You already have this item.');
        end if;
        return public._fail('already_collected', 'Someone else has already collected this item.');
      end if;
      insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, due_at)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_now, public._compute_due_at(v_asset.facility_id, v_now));
      update public.assets set status = 'checked_out', updated_at = v_now where id = v_asset.id;
      v_event_type := 'collected';

    elsif p_action = 'return' then
      if v_asset.status <> 'checked_out' or v_open.staff_id is distinct from v_staff.id then
        return public._fail('not_holder', 'You are not holding this item, so you can''t return it.');
      end if;
      update public.custody set returned_at = v_now where id = v_open.id;
      update public.assets set status = 'available', updated_at = v_now where id = v_asset.id;
      v_event_type := 'returned';

    else
      if v_asset.status = 'retired' then
        return public._fail('retired', 'This item has been retired.');
      elsif v_asset.status = 'faulty' then
        return public._fail('already_faulty', 'This item has already been reported faulty.');
      elsif v_asset.status = 'checked_out' then
        if v_open.staff_id is distinct from v_staff.id then
          return public._fail('checked_out_other', 'This item is checked out. Ask the person holding it, or a manager.');
        end if;
        update public.custody set returned_at = v_now where id = v_open.id;
        insert into public.asset_events (org_id, facility_id, asset_id, staff_id, kiosk_id, type, note)
          values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_kiosk.id, 'returned',
                  'Returned with fault report');
      end if;
      update public.assets set status = 'faulty', updated_at = v_now where id = v_asset.id;
      v_event_type := 'fault_reported';
    end if;

    v_result := jsonb_build_object(
      'ok', true, 'action', p_action, 'at', v_now, 'timezone', v_fac.timezone,
      'facility_name', v_fac.name, 'staff_name', v_staff.display_name,
      'asset', jsonb_build_object('id', v_asset.id, 'name', v_asset.name, 'short_code', v_asset.short_code));

    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, kiosk_id, type, note,
                                     idempotency_key, response, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_kiosk.id, v_event_type,
              v_note, p_idempotency_key, v_result - 'staff_name', v_now);   -- names are not written into the permanent record
    return v_result;

  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'custody_one_open_per_asset' then
      return public._fail('already_collected', 'Someone else has already collected this item.');
    end if;
    if v_constraint = 'asset_events_facility_id_idempotency_key_key' then
      select * into v_existing from public.asset_events
        where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
      if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id
         and v_existing.type = v_expected_type and v_existing.response is not null then
        return v_existing.response || jsonb_build_object('staff_name', v_staff.display_name);   -- the name is joined in at read time
      end if;
      return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
    end if;
    raise;
  end;
end;
$$;

-- Replaces a facility's shifts and due-time rules in one step.
-- p_shifts: [{ "name": "Day", "start": "07:00", "end": "15:00" }, ...]  (at most 6, none overlapping, overnight allowed)
create function public.set_facility_rules(p_facility_id uuid, p_due_rule text, p_hours integer, p_grace_minutes integer, p_shifts jsonb) returns void
language plpgsql security definer
set search_path = public, pg_temp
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
    if lower(v_name) = any (v_names) then raise exception 'Shift names must be different'; end if;
    v_names := v_names || lower(v_name);
    begin
      v_start := (v_s->>'start')::time; v_end := (v_s->>'end')::time;
    exception when others then raise exception 'Shift times must look like 07:00'; end;
    if v_start is null or v_end is null or v_start = v_end then raise exception 'A shift must start and end at different times'; end if;
    insert into _new_shifts values (v_name, v_start, v_end);
  end loop;
  -- no minute of the day may belong to two shifts
  if exists (
    select 1 from generate_series(0, 1439) m
      join _new_shifts s on (case when s.starts_at < s.ends_at then m >= extract(hour from s.starts_at) * 60 + extract(minute from s.starts_at) and m < extract(hour from s.ends_at) * 60 + extract(minute from s.ends_at)
                                  else m >= extract(hour from s.starts_at) * 60 + extract(minute from s.starts_at) or m < extract(hour from s.ends_at) * 60 + extract(minute from s.ends_at) end)
     group by m having count(*) > 1) then
    raise exception 'Shifts must not overlap';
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
