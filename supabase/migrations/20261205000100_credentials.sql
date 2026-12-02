-- AssetTap Wave C / M2.2: credential redesign (additive in data, replaces the staff sign-in functions).
-- Employee ID identifies (not secret); a separate 6-digit PIN authenticates. The PIN hash is
-- HMAC-SHA256(pepper, 'pin:v1:' || org_id || ':' || lower(employee_ref) || ':' || pin), computed on the server only.
-- First PIN comes from a manager-issued one-time setup code, never from the Employee ID alone.
-- Existing credentials become "legacy": they can no longer collect or return, only be re-issued a setup code.
-- Failure counters are per ID-and-source, per ID across public (QR) sources, and per source, so label flooding
-- or a stranger guessing at one source cannot lock tablets or other people out. The facility-wide lock is gone;
-- a facility sees an alert instead.

-- ------------------------------------------------------------------ people

create table public.people (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  employee_ref text check (employee_ref is null or employee_ref ~ '^[A-Za-z0-9][A-Za-z0-9._/#-]{0,39}$'),
  credential_state text not null default 'setup_pending' check (credential_state in ('legacy', 'setup_pending', 'active')),
  pin_hash text check (pin_hash is null or pin_hash ~ '^[0-9a-f]{64}$'),
  pepper_version smallint not null default 1,
  pin_set_at timestamptz,
  setup_hash text check (setup_hash is null or setup_hash ~ '^[0-9a-f]{64}$'),
  setup_expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, org_id)
);
create unique index people_employee_ref_unique on public.people (org_id, lower(employee_ref)) where employee_ref is not null;

alter table public.staff add column person_id uuid;
-- Every existing staff row becomes a person (same id). The first holder of an Employee ID in an organisation keeps it.
insert into public.people (id, org_id, employee_ref, credential_state)
select s.id, s.org_id,
       case when s.employee_ref is not null and row_number() over (partition by s.org_id, lower(s.employee_ref) order by s.created_at, s.id) = 1
            then s.employee_ref end,
       'legacy'
  from public.staff s;
update public.staff set person_id = id;
alter table public.staff alter column person_id set not null;
alter table public.staff add constraint staff_person_fk foreign key (person_id, org_id) references public.people (id, org_id);
create unique index staff_person_facility_unique on public.staff (person_id, facility_id);
create index staff_person_fk_idx on public.staff (person_id, org_id);
grant select (person_id) on public.staff to authenticated;   -- not secret; the people policy and the staff list join on it
alter table public.staff alter column pin_hash drop not null;   -- old per-facility credential, kept only as the legacy record

alter table public.people enable row level security;
create policy people_select on public.people for select to authenticated
  using (org_id in (select public.orgs_with_permission('view'))
         or id in (select s.person_id from public.staff s where s.facility_id in (select public.facilities_with_permission('view'))));
grant select (id, org_id, employee_ref, credential_state, pin_set_at, setup_expires_at, created_at) on public.people to authenticated;   -- never the hashes

-- ------------------------------------------------------------- attempts

alter table public.pin_attempts add column subject text;     -- lower-cased Employee ID that was tried (exists or not)
alter table public.pin_attempts add column kind text not null default 'sign_in' check (kind in ('sign_in', 'setup'));
create index pin_attempts_subject_failures on public.pin_attempts (facility_id, subject, created_at) where not success;

create or replace function public._pin_limits() returns jsonb
language sql immutable
set search_path = pg_temp
as $$ select '{"subject_source_15m": 5, "subject_public_15m": 15, "public_source_15m": 20, "kiosk_source_15m": 40, "facility_alert_15m": 30}'::jsonb; $$;

-- Shared check used by sign-in and setup. Returns an error response, or null when the attempt may proceed.
create function public._signin_blocked(p_facility uuid, p_source text, p_subject text, p_now timestamptz) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_lim jsonb := public._pin_limits();
  c_window constant interval := interval '15 minutes';
  v_src integer;
  v_subj_src integer;
  v_subj_pub integer;
begin
  select count(*) into v_src from public.pin_attempts
    where facility_id = p_facility and source_key = p_source and not success and cleared_at is null and created_at > p_now - c_window;
  if v_src >= (case when p_source like 'kiosk:%' then (v_lim->>'kiosk_source_15m') else (v_lim->>'public_source_15m') end)::int then
    return public._fail('rate_limited', 'Too many attempts from here. Please wait a few minutes, or ask a manager.');
  end if;
  select count(*) filter (where source_key = p_source),
         count(*) filter (where source_key like 'src:%')
    into v_subj_src, v_subj_pub
    from public.pin_attempts
    where facility_id = p_facility and subject = p_subject and not success and cleared_at is null and created_at > p_now - c_window;
  if v_subj_src >= (v_lim->>'subject_source_15m')::int
     or (p_source like 'src:%' and v_subj_pub >= (v_lim->>'subject_public_15m')::int) then
    return public._fail('rate_limited', 'Too many attempts for that ID. Please wait a few minutes, or ask a manager.');
  end if;
  return null;
end;
$$;
revoke all on function public._signin_blocked(uuid, text, text, timestamptz) from public, anon, authenticated, service_role;

-- ------------------------------------------------------- sign-in function

drop function public.perform_asset_action(text, text, text, text, text, uuid, uuid, text);

create function public.perform_asset_action(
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
      return v_existing.response;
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
      insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_now);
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
              v_note, p_idempotency_key, v_result, v_now);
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
        return v_existing.response;
      end if;
      return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
    end if;
    raise;
  end;
end;
$$;
revoke all on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text) to service_role;

-- --------------------------------------------------- first-time PIN setup

-- Staff-facing (service_role only). The setup code was issued by a manager; the new PIN hash is computed by the server.
create function public.complete_pin_setup(
  p_facility_id uuid, p_employee_ref text, p_setup_hash text, p_pin_hash text, p_source_key text
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_person public.people;
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
  v_source text := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  v_now timestamptz;
  v_blocked jsonb;
begin
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_setup_hash is null or p_setup_hash !~ '^[0-9a-f]{64}$'
     or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then return public._fail('bad_request', 'Invalid request.'); end if;

  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  perform pg_advisory_xact_lock(hashtextextended('assettap:id:' || v_fac.id::text || ':' || v_emp, 0));
  v_now := clock_timestamp();
  v_blocked := public._signin_blocked(v_fac.id, v_source, v_emp, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and lower(p.employee_ref) = v_emp for update of p;
  if v_person.id is null or v_person.setup_hash is distinct from p_setup_hash
     or v_person.setup_expires_at is null or v_person.setup_expires_at < v_now then
    insert into public.pin_attempts (facility_id, source_key, success, subject, kind) values (v_fac.id, v_source, false, v_emp, 'setup');
    return public._fail('setup_invalid', 'That ID or setup code didn''t work, or the code has expired. Ask a manager for a new one.');
  end if;

  update public.people
     set pin_hash = p_pin_hash, credential_state = 'active', pepper_version = 1, pin_set_at = v_now,
         setup_hash = null, setup_expires_at = null
   where id = v_person.id;
  insert into public.pin_attempts (facility_id, source_key, success, subject, kind) values (v_fac.id, v_source, true, v_emp, 'setup');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.complete_pin_setup(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.complete_pin_setup(uuid, text, text, text, text) to service_role;

-- ------------------------------------------------------- manager functions

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked'));

drop function public.create_staff(uuid, text, text);
drop function public.set_staff_pin(uuid, text);

create function public.create_staff(p_facility_id uuid, p_display_name text, p_employee_ref text, p_setup_hash text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_person uuid;
  v_id uuid;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_staff');
  if p_employee_ref is null or p_employee_ref !~ '^[A-Za-z0-9][A-Za-z0-9._/#-]{0,39}$' then raise exception 'Invalid Employee ID'; end if;
  if p_setup_hash is null or p_setup_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid setup code'; end if;
  insert into public.people (org_id, employee_ref, credential_state, setup_hash, setup_expires_at)
    values (v_fac.org_id, trim(p_employee_ref), 'setup_pending', p_setup_hash, now() + interval '7 days')
    returning id into v_person;
  insert into public.staff (org_id, facility_id, display_name, person_id)
    values (v_fac.org_id, v_fac.id, trim(p_display_name), v_person) returning id into v_id;
  perform public._audit(v_fac.org_id, v_fac.id, 'staff_created', v_id, trim(p_display_name));
  return v_id;
end;
$$;

-- Starts (or restarts) PIN setup for someone: clears any PIN, stores the hash of a one-time code, expires in 7 days.
-- Also how a legacy person, or one without an Employee ID, gets an ID.
create function public.issue_setup_code(p_staff_id uuid, p_employee_ref text, p_setup_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_person public.people;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  if p_setup_hash is null or p_setup_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid setup code'; end if;
  select * into v_person from public.people where id = v_staff.person_id for update;
  if p_employee_ref is not null then
    if p_employee_ref !~ '^[A-Za-z0-9][A-Za-z0-9._/#-]{0,39}$' then raise exception 'Invalid Employee ID'; end if;
    update public.people set employee_ref = trim(p_employee_ref) where id = v_person.id;
  elsif v_person.employee_ref is null then
    raise exception 'This person needs an Employee ID first';
  end if;
  update public.people
     set pin_hash = null, credential_state = 'setup_pending', setup_hash = p_setup_hash, setup_expires_at = now() + interval '7 days'
   where id = v_person.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'setup_code_issued', v_staff.id, v_staff.display_name);
end;
$$;

create function public.unlock_staff(p_staff_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_emp text;
  v_n integer;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'unlock_pin');
  select lower(employee_ref) into v_emp from public.people where id = v_staff.person_id;
  update public.pin_attempts set cleared_at = now()
    where facility_id = v_staff.facility_id and subject = v_emp and not success and cleared_at is null;
  get diagnostics v_n = row_count;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'staff_unlocked', v_staff.id, v_n || ' failed attempts cleared');
end;
$$;

-- p_rows: [{ "employee_ref": "1001", "display_name": "Alex Demo", "setup_hash": "<64 hex>" }, ...]  (max 500)
-- Returns { created: [{employee_ref, id}], skipped_existing: [employee_ref] }. An Employee ID that already exists in the
-- organisation is skipped, so re-uploading a file is safe.
create or replace function public.create_staff_bulk(p_facility_id uuid, p_rows jsonb) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_row jsonb;
  v_person uuid;
  v_id uuid;
  v_ref text;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_staff');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Import must contain between 1 and 500 people';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_ref := trim(v_row->>'employee_ref');
    if v_ref is null or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9._/#-]{0,39}$' then raise exception 'Invalid Employee ID in file'; end if;
    if (v_row->>'setup_hash') !~ '^[0-9a-f]{64}$' then raise exception 'Invalid setup code'; end if;
    if length(trim(coalesce(v_row->>'display_name', ''))) not between 1 and 80 then raise exception 'Invalid name in file'; end if;
    if exists (select 1 from public.people where org_id = v_fac.org_id and lower(employee_ref) = lower(v_ref)) then
      v_skipped := v_skipped || to_jsonb(v_ref);
      continue;
    end if;
    insert into public.people (org_id, employee_ref, credential_state, setup_hash, setup_expires_at)
      values (v_fac.org_id, v_ref, 'setup_pending', v_row->>'setup_hash', now() + interval '7 days') returning id into v_person;
    insert into public.staff (org_id, facility_id, display_name, person_id)
      values (v_fac.org_id, v_fac.id, trim(v_row->>'display_name'), v_person) returning id into v_id;
    v_created := v_created || jsonb_build_object('employee_ref', v_ref, 'id', v_id);
  end loop;
  perform public._audit(v_fac.org_id, v_fac.id, 'staff_bulk_imported', v_fac.id,
    jsonb_array_length(v_created) || ' added, ' || jsonb_array_length(v_skipped) || ' skipped');
  return jsonb_build_object('created', v_created, 'skipped_existing', v_skipped);
end;
$$;

-- Facility view of sign-in pressure. There is no facility-wide lock any more: `alert` means "look at this".
create or replace function public.facility_pin_status(p_facility_id uuid) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_lim jsonb := public._pin_limits();
  v_15 integer;
  v_day integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'view');
  select count(*) filter (where created_at > now() - interval '15 minutes'), count(*)
    into v_15, v_day
    from public.pin_attempts
    where facility_id = v_fac.id and not success and cleared_at is null and created_at > now() - interval '24 hours';
  return jsonb_build_object('failed_15m', v_15, 'failed_24h', v_day, 'locked', false,
    'alert', v_15 >= (v_lim->>'facility_alert_15m')::int);
end;
$$;

-- Labels and tablets also need the organisation so the server can compute the sign-in hash.
create or replace function public.public_asset_info(p_qr_token text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_a public.assets;
  v_f public.facilities;
begin
  select * into v_a from public.assets where qr_token = p_qr_token;
  if v_a.id is null or v_a.status = 'retired' then
    return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
  end if;
  select * into v_f from public.facilities where id = v_a.facility_id;
  return jsonb_build_object('ok', true, 'asset_name', v_a.name, 'facility_id', v_f.id, 'org_id', v_f.org_id,
                            'facility_name', v_f.name, 'timezone', v_f.timezone);
end;
$$;

create or replace function public.kiosk_by_device(p_device_hash text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_k public.kiosks;
  v_f public.facilities;
begin
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
  end if;
  select * into v_k from public.kiosks where token_hash = p_device_hash and revoked_at is null;
  if v_k.id is null then
    return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
  end if;
  select * into v_f from public.facilities where id = v_k.facility_id;
  return jsonb_build_object('ok', true, 'kiosk_id', v_k.id, 'kiosk_name', v_k.name,
                            'facility_id', v_f.id, 'org_id', v_f.org_id, 'facility_name', v_f.name, 'timezone', v_f.timezone);
end;
$$;

revoke all on function public.create_staff(uuid, text, text, text), public.issue_setup_code(uuid, text, text),
  public.unlock_staff(uuid), public.create_staff_bulk(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_staff(uuid, text, text, text), public.issue_setup_code(uuid, text, text),
  public.unlock_staff(uuid), public.create_staff_bulk(uuid, jsonb) to authenticated;
