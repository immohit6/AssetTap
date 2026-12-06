-- AssetTap Dock device identity (additive). Hardware-neutral: no protocol, firmware or vendor detail lives here.
-- A physical controller is a registered, revocable identity bound to ONE dock (and so to one organisation and facility). It proves itself with a
-- secret (shown once at registration; only its hash is stored) and a rising counter, so a copied or replayed message is refused. It never holds
-- database credentials: a gateway running on the server (service role) forwards its messages, and the database re-checks everything.
-- Unlock permission is a short-lived, single-use command bound to controller, dock, compartment, asset and reservation. A photographed QR code
-- can never create one: only a signed-in manager registers controllers, and only an enrolled kiosk's reservation can be unlocked.

create table public.dock_controllers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  dock_id uuid not null,
  label text not null check (char_length(btrim(label)) between 1 and 60),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  last_counter bigint not null default 0,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text check (revoke_reason is null or char_length(revoke_reason) <= 200),
  foreign key (dock_id, facility_id) references public.docks (id, facility_id) on delete cascade,
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create unique index dock_controllers_one_live on public.dock_controllers (dock_id) where revoked_at is null;
create index dock_controllers_dock_fk on public.dock_controllers (dock_id, facility_id);
create index dock_controllers_facility_fk on public.dock_controllers (facility_id, org_id);
alter table public.dock_controllers enable row level security;
revoke all on public.dock_controllers from public, anon, authenticated, service_role;

create table public.dock_unlock_commands (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  controller_id uuid not null references public.dock_controllers (id) on delete cascade,
  reservation_id uuid not null references public.equipment_reservations (id) on delete cascade,
  dock_id uuid not null,
  bay_no integer not null,
  asset_id uuid not null references public.assets (id) on delete cascade,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  check (expires_at > issued_at and expires_at <= issued_at + interval '60 seconds'),
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index dock_unlock_commands_controller on public.dock_unlock_commands (controller_id);
create index dock_unlock_commands_reservation on public.dock_unlock_commands (reservation_id);
create index dock_unlock_commands_asset on public.dock_unlock_commands (asset_id);
create index dock_unlock_commands_facility_fk on public.dock_unlock_commands (facility_id, org_id);
alter table public.dock_unlock_commands enable row level security;
revoke all on public.dock_unlock_commands from public, anon, authenticated, service_role;

-- A command is used at most once; nothing else about it can change; it is never deleted except with its whole organisation.
create function public._unlock_command_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'Unlock commands cannot be deleted'; end if;
  if (to_jsonb(new) - 'used_at') is distinct from (to_jsonb(old) - 'used_at') or (old.used_at is not null and new.used_at is distinct from old.used_at) then
    raise exception 'An unlock command can only be marked used, once';
  end if;
  return new;
end;
$$;
create trigger dock_unlock_commands_guard before update or delete on public.dock_unlock_commands for each row execute function public._unlock_command_guard();
create trigger dock_unlock_commands_no_truncate before truncate on public.dock_unlock_commands for each statement execute function public._unlock_command_guard();

-- ---- audit labels are by action; controller events go to dock_events (append-only) and the manager audit log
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
  'dock_controller_registered', 'dock_controller_revoked'));

-- ---- manager: register and revoke a controller (the secret is returned once and never stored)
create function public.dock_controller_register(p_dock uuid, p_label text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  d public.docks;
  f public.facilities;
  v_secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  c public.dock_controllers;
begin
  select * into d from public.docks where id = p_dock;
  f := public._dock_fac(d.facility_id);
  if not d.active then raise exception 'That dock is switched off'; end if;
  if exists (select 1 from public.dock_controllers x where x.dock_id = d.id and x.revoked_at is null) then
    raise exception 'This dock already has a controller. Revoke it first to replace it.';
  end if;
  insert into public.dock_controllers (org_id, facility_id, dock_id, label, secret_hash, created_by)
    values (f.org_id, f.id, d.id, public._dock_clean(p_label, 60, 'a controller name'), encode(sha256(convert_to(v_secret, 'UTF8')), 'hex'), (select auth.uid()))
    returning * into c;
  perform public._audit(f.org_id, f.id, 'dock_controller_registered', c.id, left('Controller ' || c.label || ' for dock ' || d.name, 190));
  return jsonb_build_object('ok', true, 'id', c.id, 'secret', v_secret, 'note', 'Shown once. Store it only on the controller.');
end;
$$;

create function public.dock_controller_revoke(p_controller uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.dock_controllers; f public.facilities;
begin
  select * into c from public.dock_controllers where id = p_controller;
  f := public._dock_fac(c.facility_id);
  update public.dock_controllers set revoked_at = now(), revoked_by = (select auth.uid()), revoke_reason = left(public._dock_clean(p_reason, 200, 'a reason'), 200)
   where id = c.id and revoked_at is null returning * into c;
  if c.id is null then raise exception 'That controller is already revoked'; end if;
  update public.dock_unlock_commands set used_at = now() where controller_id = c.id and used_at is null;   -- nothing issued to it can still be used
  perform public._audit(f.org_id, f.id, 'dock_controller_revoked', c.id, left('Controller ' || c.label || ' revoked: ' || btrim(p_reason), 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---- device authentication: identity + secret + a counter that must rise. Replays and copies are refused; nothing about why is revealed.
create function public._device_auth(p_controller uuid, p_secret_hash text, p_counter bigint) returns public.dock_controllers
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.dock_controllers;
begin
  if p_controller is null or p_secret_hash is null or p_secret_hash !~ '^[0-9a-f]{64}$' or p_counter is null or p_counter < 1 then return null; end if;
  update public.dock_controllers set last_counter = p_counter, last_seen_at = clock_timestamp()
   where id = p_controller and revoked_at is null and secret_hash = p_secret_hash and p_counter > last_counter
   returning * into c;
  return c;
end;
$$;

-- Does this asset sit in a compartment of a dock that has a live controller? Then only that controller may act for it.
create function public._asset_controller(p_asset uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.id from public.dock_bays b join public.dock_controllers c on c.dock_id = b.dock_id and c.revoked_at is null where b.asset_id = p_asset;
$$;

-- ---- the original hardware-neutral functions stay for docks with no controller (simulations, software-only); for a controlled dock they refuse
alter function public.dock_authorise_unlock(uuid, uuid) rename to _dock_authorise_unlock_core;
alter function public.dock_record_device_event(uuid, text, text, jsonb) rename to _dock_record_device_event_core;
alter function public.dock_confirm_collection(uuid, text) rename to _dock_confirm_collection_core;
alter function public.dock_confirm_return(uuid, text, text, boolean) rename to _dock_confirm_return_core;

create function public.dock_authorise_unlock(p_reservation uuid, p_kiosk uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a uuid;
begin
  select asset_id into a from public.equipment_reservations where id = p_reservation;
  if public._asset_controller(a) is not null then return public._fail('controller_required', 'This dock must be unlocked by its own authenticated controller.'); end if;
  return public._dock_authorise_unlock_core(p_reservation, p_kiosk);
end;
$$;
create function public.dock_record_device_event(p_reservation uuid, p_type text, p_device_ref text, p_detail jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a uuid;
begin
  select asset_id into a from public.equipment_reservations where id = p_reservation;
  if public._asset_controller(a) is not null then return public._fail('controller_required', 'This dock must report through its own authenticated controller.'); end if;
  return public._dock_record_device_event_core(p_reservation, p_type, p_device_ref, p_detail);
end;
$$;
create function public.dock_confirm_collection(p_reservation uuid, p_device_ref text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a uuid;
begin
  select asset_id into a from public.equipment_reservations where id = p_reservation;
  if public._asset_controller(a) is not null then return public._fail('controller_required', 'This dock must confirm through its own authenticated controller.'); end if;
  return public._dock_confirm_collection_core(p_reservation, p_device_ref);
end;
$$;
create function public.dock_confirm_return(p_asset uuid, p_device_ref text, p_identity_ref text, p_presence boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if public._asset_controller(p_asset) is not null then return public._fail('controller_required', 'This dock must confirm through its own authenticated controller.'); end if;
  return public._dock_confirm_return_core(p_asset, p_device_ref, p_identity_ref, p_presence);
end;
$$;

-- ---- authenticated controller functions (service role: the gateway forwards them)
-- Issue a short-lived, single-use unlock command for a live reservation, for the controller of the dock that holds the reserved phone.
create function public.dock_ctl_authorise_unlock(p_controller uuid, p_secret_hash text, p_counter bigint, p_reservation uuid, p_kiosk uuid, p_ttl_seconds integer default 20) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.dock_controllers;
  r public.equipment_reservations;
  b public.dock_bays;
  v jsonb;
  cmd uuid;
  v_now timestamptz := clock_timestamp();
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  if p_ttl_seconds is null or p_ttl_seconds not between 5 and 60 then return public._fail('bad_request', 'Unlock commands last 5 to 60 seconds.'); end if;
  select * into r from public.equipment_reservations where id = p_reservation;
  if r.id is null or r.facility_id <> c.facility_id then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  select * into b from public.dock_bays where asset_id = r.asset_id;
  if b.dock_id is distinct from c.dock_id then return public._fail('wrong_controller', 'This phone is not in a compartment of this controller''s dock.'); end if;
  v := public._dock_authorise_unlock_core(p_reservation, p_kiosk);
  if not coalesce((v->>'ok')::boolean, false) then return v; end if;
  insert into public.dock_unlock_commands (org_id, facility_id, controller_id, reservation_id, dock_id, bay_no, asset_id, issued_at, expires_at)
    values (c.org_id, c.facility_id, c.id, r.id, c.dock_id, b.bay_no, r.asset_id, v_now, v_now + make_interval(secs => p_ttl_seconds)) returning id into cmd;
  return v || jsonb_build_object('command_id', cmd, 'bay_no', b.bay_no, 'command_expires_at', v_now + make_interval(secs => p_ttl_seconds));
end;
$$;

-- Report what the controller saw. 'unlocked' must quote a live, unused command for this controller; later events must follow it, in order.
create function public.dock_ctl_event(p_controller uuid, p_secret_hash text, p_counter bigint, p_command uuid, p_type text, p_detail jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.dock_controllers;
  k public.dock_unlock_commands;
  v_now timestamptz := clock_timestamp();
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  select * into k from public.dock_unlock_commands where id = p_command for update;
  if k.id is null or k.controller_id <> c.id then return public._fail('wrong_controller', 'That command was not issued to this controller.'); end if;
  if p_type = 'unlocked' then
    if k.used_at is not null then return jsonb_build_object('ok', true, 'duplicate', true); end if;
    if k.expires_at <= v_now then return public._fail('command_expired', 'That unlock command has expired.'); end if;
    update public.dock_unlock_commands set used_at = v_now where id = k.id;
  elsif k.used_at is null then
    return public._fail('out_of_order', 'No unlock has been reported for that command.');
  end if;
  return public._dock_record_device_event_core(k.reservation_id, p_type, left(c.id::text, 8), coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('bay_no', k.bay_no));
end;
$$;

create function public.dock_ctl_confirm_collection(p_controller uuid, p_secret_hash text, p_counter bigint, p_command uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.dock_controllers; k public.dock_unlock_commands;
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  select * into k from public.dock_unlock_commands where id = p_command;
  if k.id is null or k.controller_id <> c.id then return public._fail('wrong_controller', 'That command was not issued to this controller.'); end if;
  return public._dock_confirm_collection_core(k.reservation_id, left(c.id::text, 8));
end;
$$;

create function public.dock_ctl_report_state(p_controller uuid, p_secret_hash text, p_counter bigint, p_asset uuid, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.dock_controllers;
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  if not exists (select 1 from public.dock_bays b where b.asset_id = p_asset and b.dock_id = c.dock_id) then
    return public._fail('wrong_controller', 'That phone is not in a compartment of this controller''s dock.');
  end if;
  return public.dock_report_hardware_state(p_asset, p_state);
end;
$$;

create function public.dock_ctl_confirm_return(p_controller uuid, p_secret_hash text, p_counter bigint, p_asset uuid, p_identity_ref text, p_presence boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c public.dock_controllers;
begin
  c := public._device_auth(p_controller, p_secret_hash, p_counter);
  if c.id is null then return public._fail('device_not_authorised', 'Controller not recognised.'); end if;
  if not exists (select 1 from public.dock_bays b where b.asset_id = p_asset and b.dock_id = c.dock_id) then
    return public._fail('wrong_controller', 'That phone does not belong in this controller''s dock.');
  end if;
  return public._dock_confirm_return_core(p_asset, left(c.id::text, 8), p_identity_ref, p_presence);
end;
$$;

-- ---- privileges: everything closed, then exactly what each caller needs
revoke all on function public._unlock_command_guard(), public._device_auth(uuid, text, bigint), public._asset_controller(uuid),
  public._dock_authorise_unlock_core(uuid, uuid), public._dock_record_device_event_core(uuid, text, text, jsonb),
  public._dock_confirm_collection_core(uuid, text), public._dock_confirm_return_core(uuid, text, text, boolean),
  public.dock_authorise_unlock(uuid, uuid), public.dock_record_device_event(uuid, text, text, jsonb), public.dock_confirm_collection(uuid, text),
  public.dock_confirm_return(uuid, text, text, boolean),
  public.dock_controller_register(uuid, text), public.dock_controller_revoke(uuid, text),
  public.dock_ctl_authorise_unlock(uuid, text, bigint, uuid, uuid, integer), public.dock_ctl_event(uuid, text, bigint, uuid, text, jsonb),
  public.dock_ctl_confirm_collection(uuid, text, bigint, uuid), public.dock_ctl_report_state(uuid, text, bigint, uuid, jsonb),
  public.dock_ctl_confirm_return(uuid, text, bigint, uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.dock_controller_register(uuid, text), public.dock_controller_revoke(uuid, text) to authenticated;
grant execute on function public.dock_authorise_unlock(uuid, uuid), public.dock_record_device_event(uuid, text, text, jsonb), public.dock_confirm_collection(uuid, text),
  public.dock_confirm_return(uuid, text, text, boolean),
  public.dock_ctl_authorise_unlock(uuid, text, bigint, uuid, uuid, integer), public.dock_ctl_event(uuid, text, bigint, uuid, text, jsonb),
  public.dock_ctl_confirm_collection(uuid, text, bigint, uuid), public.dock_ctl_report_state(uuid, text, bigint, uuid, jsonb),
  public.dock_ctl_confirm_return(uuid, text, bigint, uuid, text, boolean) to service_role;
