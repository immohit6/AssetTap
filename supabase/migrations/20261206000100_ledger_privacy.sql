-- AssetTap Wave C / M2.4: ledger privacy (additive).
-- 1. Staff names are no longer written into the permanent asset_events record: an idempotent replay joins the
--    current name in at read time. Existing copies are scrubbed once, below.
-- 2. A person can be anonymised on request (erasure or correction) without breaking history: their name and Employee ID are
--    removed everywhere, while every event, time, asset and the order of events stays exactly as it was.
-- 3. The append-only triggers still refuse every change, except this one narrow, privileged path.

create or replace function public.asset_events_immutable() returns trigger
language plpgsql
set search_path = pg_temp
as $$
begin
  -- Only the privacy function may remove a staff name from the stored response, and may change nothing else.
  if tg_op = 'UPDATE'
     and current_setting('assettap.ledger_redact', true) = 'on'
     and (to_jsonb(new) - 'response') = (to_jsonb(old) - 'response')
     and new.response is not distinct from (old.response - 'staff_name') then
    return new;
  end if;
  raise exception 'asset_events is append-only' using errcode = '42501';
end;
$$;

create or replace function public.audit_log_immutable() returns trigger
language plpgsql
set search_path = pg_temp
as $$
begin
  -- Only the privacy function may blank the free-text detail and the actor e-mail of rows about a person.
  if tg_op = 'UPDATE'
     and current_setting('assettap.ledger_redact', true) = 'on'
     and (to_jsonb(new) - 'detail') = (to_jsonb(old) - 'detail')
     and new.detail = 'Redacted for privacy' then
    return new;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end;
$$;

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised'));

-- One-off scrub of names already stored in responses (history, times and ids are untouched).
select set_config('assettap.ledger_redact', 'on', true);
update public.asset_events set response = response - 'staff_name' where response ? 'staff_name';
select set_config('assettap.ledger_redact', 'off', true);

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

-- Removes a person's name and Employee ID everywhere while keeping the equipment history complete.
-- The person must already be deactivated (in every facility they are assigned to).
create function public.anonymise_staff(p_staff_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_ids uuid[];
  v_emp text;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  select array_agg(id) into v_ids from public.staff where person_id = v_staff.person_id;
  if exists (select 1 from public.staff where person_id = v_staff.person_id and active) then
    raise exception 'Deactivate this person before removing their details';
  end if;
  select lower(employee_ref) into v_emp from public.people where id = v_staff.person_id;

  perform set_config('assettap.ledger_redact', 'on', true);
  update public.asset_events set response = response - 'staff_name' where staff_id = any (v_ids) and response ? 'staff_name';
  update public.audit_log set detail = 'Redacted for privacy' where subject_id = any (v_ids) and detail is not null and detail <> 'Redacted for privacy';
  perform set_config('assettap.ledger_redact', 'off', true);

  update public.staff set display_name = 'Former staff member' where id = any (v_ids);
  update public.people set employee_ref = null, credential_state = 'legacy', pin_hash = null, setup_hash = null, setup_expires_at = null
    where id = v_staff.person_id;
  if v_emp is not null then delete from public.pin_attempts where subject = v_emp and facility_id in (select facility_id from public.staff where person_id = v_staff.person_id); end if;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'staff_anonymised', v_staff.id, 'Name and Employee ID removed');
end;
$$;
revoke all on function public.anonymise_staff(uuid) from public, anon, authenticated, service_role;
grant execute on function public.anonymise_staff(uuid) to authenticated;
