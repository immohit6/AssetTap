-- AssetTap Dock physical safety (additive). Hardware-neutral.
--  * Telemetry freshness: fresh / stale / unknown / offline / sensor fault / door-or-lock fault, with a configurable window per facility.
--    Applies only to phones sitting in a compartment of a dock that has a live controller ("physically secured"). Software-only QR tracking is unchanged.
--  * A reservation whose unlock may have run is never auto-released; it becomes "needs_reconciliation" until verified hardware status or a manager resolves it.
--  * A secured phone cannot be marked collected by a manual QR scan; a manager can record custody through a separate, audited emergency workflow.
--  * Return needs identity + presence + door closed + relocked on fresh telemetry. Returns by QR still always work, but the phone is not offered
--    automatically until the dock confirms it is ready.

alter table public.facilities add column telemetry_fresh_seconds integer not null default 120 check (telemetry_fresh_seconds between 15 and 3600);

alter table public.dock_events drop constraint dock_events_type_check;
alter table public.dock_events add constraint dock_events_type_check check (type in (
  'requested', 'allocated', 'reserved', 'unlock_authorised', 'unlocked', 'removed', 'custody_recorded', 'relocked',
  'reservation_cancelled', 'reservation_expired', 'needs_reconciliation', 'reconciliation_resolved', 'no_phone_available',
  'return_started', 'return_unlocked', 'return_presence', 'return_verified', 'return_recorded', 'wrong_item', 'exit_check',
  'telemetry_blocked', 'return_unverified', 'emergency_custody', 'emergency_return'));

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
  'dock_controller_registered', 'dock_controller_revoked', 'telemetry_settings_changed', 'emergency_custody'));

-- ---- is this phone physically secured, and what does the hardware currently say?
create function public._asset_secured(p_asset uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.dock_bays b join public.dock_controllers c on c.dock_id = b.dock_id and c.revoked_at is null where b.asset_id = p_asset); $$;

create function public._telemetry_status(p_asset uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  h public.asset_hardware_state;
  v_fresh integer;
begin
  if not public._asset_secured(p_asset) then return 'not_applicable'; end if;
  select f.telemetry_fresh_seconds into v_fresh from public.assets a join public.facilities f on f.id = a.facility_id where a.id = p_asset;
  select * into h from public.asset_hardware_state where asset_id = p_asset;
  if h.asset_id is null then return 'unknown'; end if;
  if h.reported_at < clock_timestamp() - make_interval(secs => v_fresh) then return 'stale'; end if;
  if h.dock_online is false then return 'offline'; end if;
  if h.hardware_fault is true then return 'sensor_fault'; end if;
  if h.door_closed is false or h.lock_ok is false then return 'door_lock_fault'; end if;
  if h.present is false or h.compartment_available is false then return 'not_present'; end if;
  if h.present is null or h.door_closed is null or h.lock_ok is null or h.dock_online is null then return 'unknown'; end if;
  return 'fresh';
end;
$$;

-- For a secured phone, "ready" now needs fresh, healthy telemetry on top of the older checks. Unsecured phones are judged exactly as before.
alter function public._hardware_ok(uuid) rename to _hardware_ok_basic;
create function public._hardware_ok(p_asset uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if public._asset_secured(p_asset) and public._telemetry_status(p_asset) <> 'fresh' then return false; end if;
  return public._hardware_ok_basic(p_asset);
end;
$$;

-- ---- reservations whose unlock may have run are never released by the clock or by a cancel
create function public._reservation_hw_pending() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if old.status = 'reserved' and new.status in ('cancelled', 'expired')
     and exists (select 1 from public.dock_events e where e.reservation_id = old.id and e.type = 'unlock_authorised')
     and not exists (select 1 from public.dock_events e where e.reservation_id = old.id and e.type = 'relocked') then
    new.status := 'needs_reconciliation';
    new.closed_at := null;
    new.close_reason := left('unlock may have run: ' || coalesce(new.close_reason, 'released'), 200);
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, detail)
      values (old.org_id, old.facility_id, old.id, old.asset_id, old.staff_id, 'needs_reconciliation', 'system', jsonb_build_object('reason', 'unlock may have run'));
  end if;
  return new;
end;
$$;
create trigger equipment_reservations_hw_pending before update of status on public.equipment_reservations for each row execute function public._reservation_hw_pending();

create or replace function public._expire_reservations(p_facility uuid, p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer; m integer;
begin
  -- a claim whose unlock was authorised may already have opened a compartment: hold it for verified hardware status or a manager
  update public.equipment_reservations q set status = 'needs_reconciliation', closed_at = null, close_reason = 'unlock may have run: not collected in time'
   where q.facility_id = p_facility and q.status = 'reserved' and q.expires_at <= p_now
     and exists (select 1 from public.dock_events e where e.reservation_id = q.id and e.type = 'unlock_authorised')
     and not exists (select 1 from public.dock_events e where e.reservation_id = q.id and e.type = 'relocked');
  get diagnostics m = row_count;
  if m > 0 then
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, detail)
      select q.org_id, q.facility_id, q.id, q.asset_id, q.staff_id, 'needs_reconciliation', 'system', jsonb_build_object('reason', 'unlock may have run')
        from public.equipment_reservations q where q.facility_id = p_facility and q.status = 'needs_reconciliation' and q.close_reason = 'unlock may have run: not collected in time'
         and not exists (select 1 from public.dock_events e where e.reservation_id = q.id and e.type = 'needs_reconciliation');
  end if;
  with x as (
    update public.equipment_reservations q set status = 'expired', closed_at = p_now, close_reason = 'not collected in time'
     where q.facility_id = p_facility and q.status = 'reserved' and q.expires_at <= p_now
       and not exists (select 1 from public.dock_events e where e.reservation_id = q.id and e.type in ('removed', 'unlock_authorised'))
    returning q.*)
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source)
    select org_id, facility_id, id, asset_id, staff_id, 'reservation_expired', 'system' from x;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---- manual QR bypass: a secured phone is released by its dock only. Handovers and returns are other actions and are unaffected.
alter function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text) rename to _perform_asset_action_dock;
create function public.perform_asset_action(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text default null, p_kiosk_id uuid default null, p_asset_id uuid default null, p_note text default null, p_to_ref text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare v_asset uuid;
begin
  if p_action = 'collect' then
    select a.id into v_asset from public.assets a
     where a.id = p_asset_id or (p_qr_token is not null and (a.qr_token = p_qr_token or a.short_code = upper(btrim(p_qr_token)))) limit 1;
    if v_asset is not null and public._asset_secured(v_asset) then
      return public._fail('dock_required', 'This phone is released by its dock. Please use the dock, or ask your manager.');
    end if;
  end if;
  return public._perform_asset_action_dock(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
end;
$$;

-- ---- the controller functions now insist on fresh telemetry before unlock and before accepting a return
create or replace function public.dock_ctl_authorise_unlock(p_controller uuid, p_secret_hash text, p_counter bigint, p_reservation uuid, p_kiosk uuid, p_ttl_seconds integer default 20) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.dock_controllers;
  r public.equipment_reservations;
  b public.dock_bays;
  v jsonb;
  cmd uuid;
  t text;
  v_now timestamptz := clock_timestamp();
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  if p_ttl_seconds is null or p_ttl_seconds not between 5 and 60 then return public._fail('bad_request', 'Unlock commands last 5 to 60 seconds.'); end if;
  select * into r from public.equipment_reservations where id = p_reservation;
  if r.id is null or r.facility_id <> c.facility_id then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  select * into b from public.dock_bays where asset_id = r.asset_id;
  if b.dock_id is distinct from c.dock_id then return public._fail('wrong_controller', 'This phone is not in a compartment of this controller''s dock.'); end if;
  -- the lock first, then the state: a reservation that ended while this waited is refused by the core below
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || r.facility_id::text, 0));
  t := public._telemetry_status(r.asset_id);
  if t <> 'fresh' then
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, device_ref, detail)
      values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'telemetry_blocked', 'device', left(c.id::text, 8), jsonb_build_object('telemetry', t));
    return public._fail('telemetry_not_ready', 'The dock cannot confirm this phone is ready, so it will not unlock automatically. Please ask your manager to give you the phone.')
      || jsonb_build_object('telemetry', t, 'contingency', true);
  end if;
  v := public._dock_authorise_unlock_core(p_reservation, p_kiosk);
  if not coalesce((v->>'ok')::boolean, false) then return v; end if;
  insert into public.dock_unlock_commands (org_id, facility_id, controller_id, reservation_id, dock_id, bay_no, asset_id, issued_at, expires_at)
    values (c.org_id, c.facility_id, c.id, r.id, c.dock_id, b.bay_no, r.asset_id, v_now, v_now + make_interval(secs => p_ttl_seconds)) returning id into cmd;
  return v || jsonb_build_object('command_id', cmd, 'bay_no', b.bay_no, 'command_expires_at', v_now + make_interval(secs => p_ttl_seconds));
end;
$$;

create or replace function public.dock_ctl_confirm_return(p_controller uuid, p_secret_hash text, p_counter bigint, p_asset uuid, p_identity_ref text, p_presence boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.dock_controllers;
  a public.assets;
  t text;
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  if not exists (select 1 from public.dock_bays b where b.asset_id = p_asset and b.dock_id = c.dock_id) then
    return public._fail('wrong_controller', 'That phone does not belong in this controller''s dock.');
  end if;
  select * into a from public.assets where id = p_asset;
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || a.facility_id::text, 0));
  -- identity and presence are checked by the core; the compartment must also be closed, relocked and reporting freshly
  t := public._telemetry_status(p_asset);
  if t <> 'fresh' then
    insert into public.dock_events (org_id, facility_id, asset_id, type, source, device_ref, detail)
      values (a.org_id, a.facility_id, a.id, 'return_unverified', 'device', left(c.id::text, 8), jsonb_build_object('telemetry', t));
    return public._fail('return_not_verified', 'The dock cannot confirm the phone is back, the door closed and locked. Close the door and try again, or tell your manager.')
      || jsonb_build_object('telemetry', t);
  end if;
  return public._dock_confirm_return_core(p_asset, left(c.id::text, 8), p_identity_ref, p_presence);
end;
$$;

-- ---- manager settings and view
create function public.dock_telemetry_settings_set(p_facility uuid, p_seconds integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  if p_seconds is null or p_seconds not between 15 and 3600 then raise exception 'Hardware reports must be treated as fresh for between 15 and 3600 seconds'; end if;
  update public.facilities set telemetry_fresh_seconds = p_seconds where id = f.id;
  perform public._audit(f.org_id, f.id, 'telemetry_settings_changed', null, left('Hardware reports count as fresh for ' || p_seconds || ' seconds', 190));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.dock_telemetry(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  return jsonb_build_object('fresh_seconds', f.telemetry_fresh_seconds, 'bays', coalesce((
    select jsonb_agg(jsonb_build_object('dock', d.name, 'bay_no', b.bay_no, 'asset_id', a.id, 'phone', a.name, 'status', public._telemetry_status(a.id),
                                        'reported_at', h.reported_at) order by d.name, b.bay_no)
      from public.dock_bays b join public.docks d on d.id = b.dock_id join public.assets a on a.id = b.asset_id
      left join public.asset_hardware_state h on h.asset_id = a.id
     where d.facility_id = f.id), '[]'::jsonb));
end;
$$;

-- ---- manager emergency custody: used when the dock cannot confirm (power, network, hardware). Records who, why, what the hardware said.
create function public._emergency_snapshot(p_asset uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select to_jsonb(h) - 'asset_id' from public.asset_hardware_state h where h.asset_id = p_asset), '{}'::jsonb) || jsonb_build_object('telemetry', public._telemetry_status(p_asset)); $$;

create function public.dock_emergency_custody(p_asset uuid, p_staff uuid, p_reason text, p_hardware_state text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  f public.facilities;
  s public.staff;
  v_pin text;
  v_ref text;
  v jsonb;
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  select * into s from public.staff where id = p_staff and facility_id = a.facility_id;
  if s.id is null then raise exception 'That staff member is not at this facility'; end if;
  if p_hardware_state not in ('unknown', 'dock_offline', 'power_failure', 'door_stuck', 'manager_saw_removed') then raise exception 'Choose what the dock was doing'; end if;
  perform public._dock_clean(p_reason, 200, 'a reason');
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || f.id::text, 0));
  select pe.pin_hash, pe.employee_ref into v_pin, v_ref from public.staff st join public.people pe on pe.id = st.person_id where st.id = s.id;
  perform set_config('assettap.dock_release', a.id::text, true);
  v := public._perform_asset_action_core('collect', v_ref, v_pin, 'dock-emergency:' || gen_random_uuid()::text, 'dock:emergency', a.qr_token, null, null, null, null);
  perform set_config('assettap.dock_release', '', true);
  if not coalesce((v->>'ok')::boolean, false) then return v; end if;
  insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, detail)
    values (a.org_id, a.facility_id, a.id, s.id, 'emergency_custody', 'manager',
            jsonb_build_object('reason', left(btrim(p_reason), 200), 'authorised_by', (select auth.uid()), 'at', clock_timestamp(), 'hardware_state', p_hardware_state, 'snapshot', public._emergency_snapshot(a.id)));
  perform public._audit(f.org_id, f.id, 'emergency_custody', a.id, left('Emergency custody (' || p_hardware_state || '): ' || btrim(p_reason), 190));
  return v;
end;
$$;

create function public.dock_emergency_return(p_asset uuid, p_reason text, p_hardware_state text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  f public.facilities;
  c public.custody;
  v_pin text;
  v_ref text;
  v jsonb;
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  if p_hardware_state not in ('unknown', 'dock_offline', 'power_failure', 'door_stuck', 'manager_saw_returned') then raise exception 'Choose what the dock was doing'; end if;
  perform public._dock_clean(p_reason, 200, 'a reason');
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || f.id::text, 0));
  select * into c from public.custody where asset_id = a.id and returned_at is null;
  if c.id is null then return public._fail('not_held', 'That item is not checked out.'); end if;
  select pe.pin_hash, pe.employee_ref into v_pin, v_ref from public.staff st join public.people pe on pe.id = st.person_id where st.id = c.staff_id;
  v := public._perform_asset_action_core('return', v_ref, v_pin, 'dock-emergency-return:' || c.id::text, 'dock:emergency', a.qr_token, null, null, null, null);
  if not coalesce((v->>'ok')::boolean, false) then return v; end if;
  insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, detail)
    values (a.org_id, a.facility_id, a.id, c.staff_id, 'emergency_return', 'manager',
            jsonb_build_object('reason', left(btrim(p_reason), 200), 'authorised_by', (select auth.uid()), 'at', clock_timestamp(), 'hardware_state', p_hardware_state, 'snapshot', public._emergency_snapshot(a.id)));
  perform public._audit(f.org_id, f.id, 'emergency_custody', a.id, left('Emergency return (' || p_hardware_state || '): ' || btrim(p_reason), 190));
  return v;
end;
$$;

-- ---- privileges
revoke all on function public._asset_secured(uuid), public._telemetry_status(uuid), public._hardware_ok(uuid), public._hardware_ok_basic(uuid),
  public._reservation_hw_pending(), public._expire_reservations(uuid, timestamptz), public._perform_asset_action_dock(text, text, text, text, text, text, uuid, uuid, text, text),
  public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text), public._emergency_snapshot(uuid),
  public.dock_telemetry_settings_set(uuid, integer), public.dock_telemetry(uuid),
  public.dock_emergency_custody(uuid, uuid, text, text), public.dock_emergency_return(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text) to service_role;
grant execute on function public.dock_telemetry_settings_set(uuid, integer), public.dock_telemetry(uuid),
  public.dock_emergency_custody(uuid, uuid, text, text), public.dock_emergency_return(uuid, text, text) to authenticated;
