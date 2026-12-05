-- AssetTap Wave A / M1.3: database integrity patch (additive, forward-only).
-- Closes audit findings S-4, S-5, S-6, S-7, S-8, S-12, T-10 and the retired-label disclosure.
-- Every item has a test in tests/db/integrity.test.ts (and the concurrency suite for S-4).

-- S-12: org_id can never disagree with the facility on the ledger tables.
alter table public.custody add constraint custody_facility_id_org_id_fkey
  foreign key (facility_id, org_id) references public.facilities (id, org_id);
alter table public.asset_events add constraint asset_events_facility_id_org_id_fkey
  foreign key (facility_id, org_id) references public.facilities (id, org_id);
alter table public.audit_log add constraint audit_log_facility_id_org_id_fkey
  foreign key (facility_id, org_id) references public.facilities (id, org_id);   -- facility_id may be null (org-level events)

-- T-10: covering indexes for every foreign key (keeps parent-side checks and joins fast as tables grow).
create index if not exists asset_events_asset_fk on public.asset_events (asset_id, facility_id);
create index if not exists asset_events_staff_fk on public.asset_events (staff_id, facility_id);
create index if not exists asset_events_kiosk_fk on public.asset_events (kiosk_id, facility_id);
create index if not exists asset_events_org_fk on public.asset_events (facility_id, org_id);
create index if not exists custody_asset_fk on public.custody (asset_id, facility_id);
create index if not exists custody_staff_fk on public.custody (staff_id, facility_id);
create index if not exists custody_org_fk on public.custody (facility_id, org_id);
create index if not exists assets_org_fk on public.assets (facility_id, org_id);
create index if not exists staff_org_fk on public.staff (facility_id, org_id);
create index if not exists kiosks_org_fk on public.kiosks (facility_id, org_id);
create index if not exists audit_log_org_fk on public.audit_log (facility_id, org_id);
create index if not exists facilities_org_fk on public.facilities (org_id);
create index if not exists memberships_org_fk on public.memberships (org_id);

create or replace function public.perform_asset_action(
  p_action text,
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
  v_lim jsonb := public._pin_limits();
  c_window constant interval := interval '15 minutes';
  c_day constant interval := interval '24 hours';

  v_now timestamptz := now();
  v_kiosk public.kiosks;
  v_asset public.assets;
  v_fac public.facilities;
  v_staff public.staff;
  v_open public.custody;
  v_existing public.asset_events;
  v_source text;
  v_fail_src integer;
  v_fail_fac integer;
  v_fail_day integer;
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
  if p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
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

  -- Serialise attempts per facility so parallel bursts cannot slip past the counters.
  perform pg_advisory_xact_lock(hashtextextended('assettap:pin:' || v_fac.id::text, 0));
  v_now := clock_timestamp();   -- after any lock wait, so timestamps follow the order work was applied

  -- Retention: ~2% of calls purge attempts older than 30 days (cheap, indexed, no cron needed).
  if random() < 0.02 then
    delete from public.pin_attempts where id in (
      select id from public.pin_attempts where created_at < v_now - interval '30 days'
      order by id limit 500 for update skip locked);   -- small batches, never blocks other facilities
  end if;

  select count(*) into v_fail_src from public.pin_attempts
    where facility_id = v_fac.id and source_key = v_source and not success and cleared_at is null
      and created_at > v_now - c_window;
  select count(*) filter (where created_at > v_now - c_window), count(*) into v_fail_fac, v_fail_day
    from public.pin_attempts
    where facility_id = v_fac.id and not success and cleared_at is null and created_at > v_now - c_day;
  if v_fail_src >= (v_lim->>'src_15m')::int
     or v_fail_fac >= (v_lim->>'fac_15m')::int
     or v_fail_day >= (v_lim->>'fac_24h')::int then
    return public._fail('rate_limited', 'Too many attempts. Please wait a few minutes, or ask a manager.');
  end if;

  select * into v_staff from public.staff
    where facility_id = v_fac.id and pin_hash = p_pin_hash and active;
  if v_staff.id is null then
    insert into public.pin_attempts (facility_id, source_key, success) values (v_fac.id, v_source, false);
    return public._fail('invalid_pin', 'That PIN didn''t work. Check it and try again.');
  end if;
  insert into public.pin_attempts (facility_id, source_key, success) values (v_fac.id, v_source, true);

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
  v_now := greatest(v_now, coalesce(v_open.checked_out_at, v_now));   -- returned_at can never precede checked_out_at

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

create or replace function public.update_asset(p_asset_id uuid, p_name text, p_category text default '')
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_asset public.assets;
begin
  select * into v_asset from public.assets where id = p_asset_id;            -- read without a lock, authorise first
  perform public._require_member(v_asset.org_id);
  select * into v_asset from public.assets where id = p_asset_id for update;  -- then lock and re-read the row
  update public.assets set name = trim(p_name), category = trim(coalesce(p_category, '')), updated_at = now()
    where id = v_asset.id;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, (select auth.uid()), 'updated',
            left('Was: ' || v_asset.name || ' / ' || v_asset.category, 200));
end;
$$;

create or replace function public.manager_asset_action(p_asset_id uuid, p_action text, p_note text default null)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_asset public.assets;
  v_open public.custody;
  v_user uuid := (select auth.uid());
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
begin
  select * into v_asset from public.assets where id = p_asset_id;            -- read without a lock, authorise first
  perform public._require_member(v_asset.org_id);
  select * into v_asset from public.assets where id = p_asset_id for update;  -- then lock and re-read the row

  if p_action = 'resolve_fault' then
    if v_asset.status <> 'faulty' then raise exception 'This item is not marked faulty'; end if;
    update public.assets set status = 'available', updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'fault_resolved', v_note);

  elsif p_action = 'retire' then
    if v_asset.status = 'retired' then raise exception 'This item is already retired'; end if;
    update public.custody set returned_at = now()
      where asset_id = v_asset.id and returned_at is null returning * into v_open;
    update public.assets set status = 'retired', updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_open.staff_id, v_user, 'retired',
              coalesce(v_note, case when v_open.id is not null then 'Retired while checked out' end));

  elsif p_action = 'force_return' then
    if v_asset.status <> 'checked_out' then raise exception 'This item is not checked out'; end if;
    update public.custody set returned_at = now()
      where asset_id = v_asset.id and returned_at is null returning * into v_open;
    update public.assets set status = 'available', updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_open.staff_id, v_user, 'returned',
              coalesce(v_note, 'Returned by a manager'));

  elsif p_action = 'rotate_qr' then
    if v_asset.status = 'retired' then raise exception 'Retired items cannot get a new label'; end if;
    update public.assets set qr_token = public._new_qr_token(), updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'qr_rotated', v_note);

  else
    raise exception 'Unknown action';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.reissue_kiosk_enrolment(p_kiosk_id uuid, p_enrol_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_k public.kiosks;
begin
  select * into v_k from public.kiosks where id = p_kiosk_id;            -- read without a lock, authorise first
  perform public._require_member(v_k.org_id);
  select * into v_k from public.kiosks where id = p_kiosk_id for update;  -- then lock and re-read the row
  if p_enrol_hash is null or p_enrol_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid enrolment token'; end if;
  if v_k.revoked_at is not null then raise exception 'This kiosk has been revoked'; end if;
  update public.kiosks
    set enrol_token_hash = p_enrol_hash, enrol_expires_at = now() + interval '24 hours',
        token_hash = null, enrolled_at = null
    where id = v_k.id;
  perform public._audit(v_k.org_id, v_k.facility_id, 'kiosk_link_reissued', v_k.id, v_k.name);
end;
$$;

create or replace function public.revoke_kiosk(p_kiosk_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_k public.kiosks;
begin
  select * into v_k from public.kiosks where id = p_kiosk_id;            -- read without a lock, authorise first
  perform public._require_member(v_k.org_id);
  select * into v_k from public.kiosks where id = p_kiosk_id for update;  -- then lock and re-read the row
  update public.kiosks
    set revoked_at = coalesce(revoked_at, now()), token_hash = null, enrol_token_hash = null
    where id = v_k.id;
  perform public._audit(v_k.org_id, v_k.facility_id, 'kiosk_revoked', v_k.id, v_k.name);
end;
$$;

create or replace function public.create_kiosk(p_facility_id uuid, p_name text, p_enrol_hash text) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_id uuid;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_member(v_fac.org_id);
  if p_enrol_hash is null or p_enrol_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid enrolment token'; end if;
  insert into public.kiosks (org_id, facility_id, name, enrol_token_hash, enrol_expires_at)
    values (v_fac.org_id, v_fac.id, trim(p_name), p_enrol_hash, now() + interval '24 hours')
    returning id into v_id;
  perform public._audit(v_fac.org_id, v_fac.id, 'kiosk_created', v_id, trim(p_name));
  return v_id;
end;
$$;

create or replace function public.enrol_kiosk(p_enrol_hash text, p_device_hash text) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_k public.kiosks;
begin
  if p_enrol_hash is null or p_enrol_hash !~ '^[0-9a-f]{64}$' or p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('enrol_invalid', 'This enrolment link is not valid any more. Ask a manager for a new one.');   -- never consumes the link
  end if;
  update public.kiosks
    set token_hash = p_device_hash, enrol_token_hash = null, enrol_expires_at = null, enrolled_at = now()
    where enrol_token_hash = p_enrol_hash
      and enrol_expires_at > now()
      and revoked_at is null
    returning * into v_k;
  if v_k.id is null then
    return public._fail('enrol_invalid', 'This enrolment link is not valid any more. Ask a manager for a new one.');
  end if;
  return jsonb_build_object('ok', true, 'kiosk_id', v_k.id, 'name', v_k.name);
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
                            'facility_id', v_f.id, 'facility_name', v_f.name, 'timezone', v_f.timezone);
end;
$$;

create or replace function public.create_organization_with_facility(
  p_org_name text, p_facility_name text,
  p_timezone text default 'Australia/Melbourne', p_overdue_hours integer default 12
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_fac uuid;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:org:' || v_user::text, 0));   -- two parallel calls cannot both pass the check
  if exists (select 1 from public.memberships where user_id = v_user) then
    raise exception 'You already belong to an organisation';
  end if;
  if p_timezone not in (select name from pg_timezone_names) then
    raise exception 'Unknown time zone';
  end if;
  insert into public.organizations (name) values (trim(p_org_name)) returning id into v_org;
  insert into public.memberships (user_id, org_id, role) values (v_user, v_org, 'owner');
  insert into public.facilities (org_id, name, timezone, overdue_hours)
    values (v_org, trim(p_facility_name), p_timezone, p_overdue_hours) returning id into v_fac;
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;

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
  return jsonb_build_object('ok', true, 'asset_name', v_a.name, 'facility_id', v_f.id,
                            'facility_name', v_f.name, 'timezone', v_f.timezone);
end;
$$;
