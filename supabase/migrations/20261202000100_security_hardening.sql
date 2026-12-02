-- AssetTap: security hardening (commercial-readiness pass).
--  1. Daily facility-wide ceiling on wrong PINs (closes slow, distributed PIN guessing).
--  2. Managers can see wrong-PIN pressure and unlock PIN entry (evidence is kept, not deleted).
--  3. Append-only admin audit log for staff / PIN / tablet / lockout changes.
--  4. pin_attempts retention (opportunistic purge) so the table cannot grow without bound.
--  5. Fixed search_path on the remaining helper functions.

-- ------------------------------------------------------------ pin_attempts

alter table public.pin_attempts add column cleared_at timestamptz;
create index pin_attempts_created_at on public.pin_attempts (created_at);

-- Single source of truth for the limits.
create function public._pin_limits() returns jsonb
language sql immutable
set search_path = pg_temp
as $$ select '{"src_15m": 5, "fac_15m": 60, "fac_24h": 100}'::jsonb; $$;

-- Hardening of existing helpers (fixed search_path).
alter function public._fail(text, text) set search_path = pg_temp;
alter function public.asset_display_status(text, timestamptz, integer, timestamptz) set search_path = pg_temp;
alter function public.asset_events_immutable() set search_path = pg_temp;

-- ----------------------------------------------------------- audit log

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid references public.facilities (id),
  actor_user_id uuid not null,          -- no FK on purpose: the log must outlive the user
  actor_email text,
  action text not null check (action in (
    'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
    'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared')),
  subject_id uuid,
  detail text check (detail is null or char_length(detail) <= 200),
  created_at timestamptz not null default now()
);
create index audit_log_org_time on public.audit_log (org_id, created_at desc);

create function public.audit_log_immutable() returns trigger
language plpgsql
set search_path = pg_temp
as $$
begin
  raise exception 'audit_log is append-only' using errcode = '42501';
end;
$$;
create trigger audit_log_no_update_delete before update or delete on public.audit_log
  for each row execute function public.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_log_immutable();

alter table public.audit_log enable row level security;
create policy audit_log_select on public.audit_log for select to authenticated
  using (public.is_org_member(org_id));
revoke all on public.audit_log from public, anon, authenticated, service_role;
grant select on public.audit_log to authenticated;
revoke all on function public.audit_log_immutable() from public, anon, authenticated, service_role;

create function public._actor_email() returns text
language sql stable
set search_path = pg_temp
as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email', ''); $$;

create function public._audit(p_org uuid, p_facility uuid, p_action text, p_subject uuid, p_detail text)
returns void
language sql
set search_path = public, pg_temp
as $$
  insert into public.audit_log (org_id, facility_id, actor_user_id, actor_email, action, subject_id, detail)
  values (p_org, p_facility, (select auth.uid()), public._actor_email(), p_action, p_subject, left(p_detail, 200));
$$;
revoke all on function public._pin_limits(), public._actor_email(),
  public._audit(uuid, uuid, text, uuid, text) from public, anon, authenticated, service_role;

-- ------------------------------------- manager functions, now audited

create or replace function public.create_staff(p_facility_id uuid, p_display_name text, p_pin_hash text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_id uuid;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_member(v_fac.org_id);
  insert into public.staff (org_id, facility_id, display_name, pin_hash)
    values (v_fac.org_id, v_fac.id, trim(p_display_name), p_pin_hash) returning id into v_id;
  perform public._audit(v_fac.org_id, v_fac.id, 'staff_created', v_id, trim(p_display_name));
  return v_id;
end;
$$;

create or replace function public.set_staff_pin(p_staff_id uuid, p_pin_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_staff public.staff;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_member(v_staff.org_id);
  update public.staff set pin_hash = p_pin_hash where id = v_staff.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'staff_pin_reset', v_staff.id, v_staff.display_name);
end;
$$;

create or replace function public.set_staff_active(p_staff_id uuid, p_active boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_staff public.staff;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_member(v_staff.org_id);
  update public.staff set active = p_active where id = v_staff.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id,
    case when p_active then 'staff_reactivated' else 'staff_deactivated' end, v_staff.id, v_staff.display_name);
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
  insert into public.kiosks (org_id, facility_id, name, enrol_token_hash, enrol_expires_at)
    values (v_fac.org_id, v_fac.id, trim(p_name), p_enrol_hash, now() + interval '24 hours')
    returning id into v_id;
  perform public._audit(v_fac.org_id, v_fac.id, 'kiosk_created', v_id, trim(p_name));
  return v_id;
end;
$$;

create or replace function public.reissue_kiosk_enrolment(p_kiosk_id uuid, p_enrol_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_k public.kiosks;
begin
  select * into v_k from public.kiosks where id = p_kiosk_id for update;
  perform public._require_member(v_k.org_id);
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
  select * into v_k from public.kiosks where id = p_kiosk_id for update;
  perform public._require_member(v_k.org_id);
  update public.kiosks
    set revoked_at = coalesce(revoked_at, now()), token_hash = null, enrol_token_hash = null
    where id = v_k.id;
  perform public._audit(v_k.org_id, v_k.facility_id, 'kiosk_revoked', v_k.id, v_k.name);
end;
$$;

-- --------------------------------------- PIN pressure + manager unlock

create function public.facility_pin_status(p_facility_id uuid) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_lim jsonb := public._pin_limits();
  v_15 integer;
  v_day integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_member(v_fac.org_id);
  select count(*) filter (where created_at > now() - interval '15 minutes'), count(*)
    into v_15, v_day
    from public.pin_attempts
    where facility_id = v_fac.id and not success and cleared_at is null
      and created_at > now() - interval '24 hours';
  return jsonb_build_object('failed_15m', v_15, 'failed_24h', v_day,
    'locked', v_15 >= (v_lim->>'fac_15m')::int or v_day >= (v_lim->>'fac_24h')::int);
end;
$$;

-- Unlock PIN entry after a lockout. Marks the failures as cleared (evidence is kept) and logs who did it.
create function public.clear_pin_lockout(p_facility_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_n integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_member(v_fac.org_id);
  update public.pin_attempts set cleared_at = now()
    where facility_id = v_fac.id and not success and cleared_at is null;
  get diagnostics v_n = row_count;
  perform public._audit(v_fac.org_id, v_fac.id, 'pin_lockout_cleared', v_fac.id, v_n || ' failed attempts cleared');
end;
$$;

-- ------------------------------------------ perform_asset_action v2
-- Same behaviour as before plus: 24h facility ceiling, cleared failures ignored, retention purge.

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

  -- Retention: ~2% of calls purge attempts older than 30 days (cheap, indexed, no cron needed).
  if random() < 0.02 then
    delete from public.pin_attempts where created_at < v_now - interval '30 days';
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

  select * into v_existing from public.asset_events
    where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id and v_existing.response is not null then
      return v_existing.response;
    end if;
    return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
  end if;

  select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;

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
      if v_existing.staff_id = v_staff.id and v_existing.response is not null then
        return v_existing.response;
      end if;
      return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
    end if;
    raise;
  end;
end;
$$;

-- ----------------------------------------------------------- privileges

revoke all on function
  public.facility_pin_status(uuid), public.clear_pin_lockout(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.facility_pin_status(uuid), public.clear_pin_lockout(uuid) to authenticated;

revoke all on function
  public.create_staff(uuid, text, text), public.set_staff_pin(uuid, text), public.set_staff_active(uuid, boolean),
  public.create_kiosk(uuid, text, text), public.reissue_kiosk_enrolment(uuid, text), public.revoke_kiosk(uuid),
  public.perform_asset_action(text, text, text, text, text, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.create_staff(uuid, text, text), public.set_staff_pin(uuid, text), public.set_staff_active(uuid, boolean),
  public.create_kiosk(uuid, text, text), public.reissue_kiosk_enrolment(uuid, text), public.revoke_kiosk(uuid)
  to authenticated;
grant execute on function public.perform_asset_action(text, text, text, text, text, uuid, uuid, text) to service_role;
