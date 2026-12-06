-- AssetTap Dock "phones must be set up before use" (additive).
--  * A per-facility switch. When ON, a phone that has no allocation row cannot be collected by a manual QR scan or from a kiosk:
--    staff are told to ask their manager. Returns, hand-overs and manager actions are unaffected. When OFF, behaviour is exactly as before.
--  * Default OFF for every existing facility (nothing changes for them). The first dock created at a facility switches it ON for that facility.
--  * A list of phones that are not set up, for the Shift Readiness page.
--  * One read function that gives the manager hardware page everything it needs (docks, model, controller status, stations, handset types).

alter table public.facilities add column phones_require_setup boolean not null default false;

-- a "phone" for this purpose: named as one, has an extension, or sits in a dock compartment
create function public._is_phone_like(p_asset uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.assets a where a.id = p_asset and (a.category ilike '%phone%' or a.extension is not null))
         or exists (select 1 from public.dock_bays b where b.asset_id = p_asset); $$;

create function public._phone_unmanaged(p_asset uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select public._is_phone_like(p_asset) and not exists (select 1 from public.asset_allocations al where al.asset_id = p_asset); $$;

-- first dock at a facility turns the switch on for that facility
create function public._dock_first_setup_on() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.docks d where d.facility_id = new.facility_id and d.id <> new.id) then
    update public.facilities set phones_require_setup = true where id = new.facility_id;
  end if;
  return new;
end;
$$;
create trigger docks_first_setup_on after insert on public.docks for each row execute function public._dock_first_setup_on();

-- gate: a manual collect of a phone that is not set up is refused while the switch is on
alter function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text) rename to _perform_asset_action_setup;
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
    if v_asset is not null and public._phone_unmanaged(v_asset)
       and exists (select 1 from public.assets a join public.facilities f on f.id = a.facility_id where a.id = v_asset and f.phones_require_setup)
       and not exists (select 1 from public.custody c where c.asset_id = v_asset and c.returned_at is null) then
      return public._fail('phone_not_set_up', 'This phone has not been set up for use yet. Please ask your manager.');
    end if;
  end if;
  return public._perform_asset_action_setup(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
end;
$$;

create function public.dock_setup_required_set(p_facility uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  if p_on is null then raise exception 'Choose on or off'; end if;
  update public.facilities set phones_require_setup = p_on where id = f.id;
  perform public._audit(f.org_id, f.id, 'dock_settings_changed', null, left('Phones must be set up before use: ' || case when p_on then 'on' else 'off' end, 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- phones that nobody has set up, for Shift Readiness (any manager who can view)
create function public.dock_unmanaged_phones(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility, 'view');
begin
  return jsonb_build_object('required', f.phones_require_setup, 'phones', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'short_code', a.short_code) order by lower(a.name))
      from public.assets a where a.facility_id = f.id and a.status <> 'retired' and public._phone_unmanaged(a.id)), '[]'::jsonb));
end;
$$;

-- everything the hardware page shows
create function public.dock_hardware_overview(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  return jsonb_build_object(
    'setup_required', f.phones_require_setup,
    'fresh_seconds', f.telemetry_fresh_seconds,
    'docks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'model', d.model, 'capacity', d.bay_capacity,
        'controller', (select jsonb_build_object('id', c.id, 'label', c.label, 'created_at', c.created_at, 'last_seen_at', c.last_seen_at)
                         from public.dock_controllers c where c.dock_id = d.id and c.revoked_at is null),
        'bays', (select jsonb_agg(jsonb_build_object('bay_no', b.bay_no, 'asset_id', b.asset_id, 'asset_name', a.name, 'handset_type', a.handset_type,
                                                     'telemetry', case when b.asset_id is null then null else public._telemetry_status(b.asset_id) end) order by b.bay_no)
                   from public.dock_bays b left join public.assets a on a.id = b.asset_id where b.dock_id = d.id)) order by d.name)
      from public.docks d where d.facility_id = f.id and d.active), '[]'::jsonb),
    'phones', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'handset_type', a.handset_type,
                          'in_dock', exists (select 1 from public.dock_bays b where b.asset_id = a.id), 'held', exists (select 1 from public.custody c where c.asset_id = a.id and c.returned_at is null)) order by lower(a.name))
      from public.assets a where a.facility_id = f.id and a.status <> 'retired' and public._is_phone_like(a.id)), '[]'::jsonb),
    'kiosks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'dock_id', k.dock_id) order by k.name)
      from public.kiosks k where k.facility_id = f.id and k.revoked_at is null), '[]'::jsonb));
end;
$$;

-- An acting responsibility always has an end. (The earlier function let a missing end mean "no end"; this closes that.)
create or replace function public.dock_staff_role_assign(p_staff uuid, p_role uuid, p_assignment text, p_ends_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  f public.facilities;
  r public.job_roles;
  v_id uuid;
begin
  select * into s from public.staff where id = p_staff;
  f := public._dock_fac(s.facility_id);
  select * into r from public.job_roles where id = p_role and org_id = f.org_id and active;
  if r.id is null then raise exception 'Choose a role from the list'; end if;
  if p_assignment not in ('primary', 'acting') then raise exception 'Choose professional designation or acting responsibility'; end if;
  if p_assignment = 'acting' and (p_ends_at is null or p_ends_at <= now() or p_ends_at > now() + interval '90 days') then
    raise exception 'An acting responsibility needs an end time in the future and within 90 days';
  end if;
  if not s.active then raise exception 'Reactivate this person first'; end if;
  insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, ends_at, assigned_by, assigned_by_email, reason)
    values (f.org_id, s.id, r.id, p_assignment, case when p_assignment = 'acting' then p_ends_at end, (select auth.uid()), public._actor_email(), public._dock_clean(p_reason, 200, 'a reason', false))
    on conflict (staff_id, role_id, assignment) where revoked_at is null do nothing
    returning id into v_id;
  if v_id is null then raise exception 'They already have that role'; end if;
  perform public._audit(f.org_id, f.id, 'staff_role_changed', s.id, left('Added ' || r.label || ' (' || p_assignment || ')' || coalesce(' until ' || to_char(p_ends_at, 'DD Mon HH24:MI') || ' UTC', ''), 190));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public._is_phone_like(uuid), public._phone_unmanaged(uuid), public._dock_first_setup_on(),
  public._perform_asset_action_setup(text, text, text, text, text, text, uuid, uuid, text, text),
  public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text),
  public.dock_setup_required_set(uuid, boolean), public.dock_unmanaged_phones(uuid), public.dock_hardware_overview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text) to service_role;
grant execute on function public.dock_setup_required_set(uuid, boolean), public.dock_unmanaged_phones(uuid), public.dock_hardware_overview(uuid) to authenticated;
