-- AssetTap Dock: launch security review fixes (additive; nothing applied before is edited).
-- 1. A dock that has ever had a controller stays "secured" when that controller is revoked, replaced or lost. Until now revoking a controller made
--    the phones look unsecured, which re-opened QR collection and the older software-only dock functions. Only an audited manager action ends it.
-- 2. Random phones are for people working as a PCA right now. A current acting responsibility decides; otherwise every current designation must be PCA.
-- 3. A software-only ("generic") dock never holds two handset types, and a retype cannot create a mix.

-- ---- 1. secured status belongs to the dock, not to the live controller
alter table public.docks add column secured_at timestamptz;
update public.docks d set secured_at = (select min(c.created_at) from public.dock_controllers c where c.dock_id = d.id)
 where exists (select 1 from public.dock_controllers c where c.dock_id = d.id);

create function public._dock_mark_secured() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update public.docks set secured_at = coalesce(secured_at, now()) where id = new.dock_id;
  return new;
end;
$$;
create trigger dock_controllers_mark_secured after insert on public.dock_controllers for each row execute function public._dock_mark_secured();

create or replace function public._asset_secured(p_asset uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.dock_bays b join public.docks d on d.id = b.dock_id where b.asset_id = p_asset and d.secured_at is not null); $$;

-- Non-null whenever only a controller may act for this phone: the live controller, or (with none live) the dock itself, so the older functions stay refused.
create or replace function public._asset_controller(p_asset uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(c.id, d.id) from public.dock_bays b join public.docks d on d.id = b.dock_id and d.secured_at is not null
    left join public.dock_controllers c on c.dock_id = d.id and c.revoked_at is null
   where b.asset_id = p_asset;
$$;

create function public.dock_unsecure(p_dock uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare d public.docks; f public.facilities; v_reason text;
begin
  select * into d from public.docks where id = p_dock;
  f := public._dock_fac(d.facility_id);
  v_reason := public._dock_clean(p_reason, 200, 'a reason');
  if d.secured_at is null then raise exception 'This dock is not in secured use'; end if;
  if exists (select 1 from public.dock_controllers c where c.dock_id = d.id and c.revoked_at is null) then
    raise exception 'Revoke the dock''s controller first';
  end if;
  if exists (select 1 from public.dock_bays b join public.equipment_reservations r on r.asset_id = b.asset_id and r.status in ('reserved', 'needs_reconciliation') where b.dock_id = d.id) then
    raise exception 'A phone in this dock has an open claim. Resolve it first';
  end if;
  update public.docks set secured_at = null where id = d.id;
  perform public._audit(f.org_id, f.id, 'dock_settings_changed', d.id, left('Dock secured use ended: ' || d.name || ': ' || v_reason, 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---- 2. random phones: judged on the capacity the person is working in right now
create or replace function public._staff_random_eligible(p_staff uuid, p_now timestamptz) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  with cur as (
    select r.assignment, jr.random_pool from public._staff_roles_now(p_staff, p_now) r join public.job_roles jr on jr.id = r.role_id
  )
  select case
    when exists (select 1 from cur where assignment = 'acting') then
      exists (select 1 from cur where assignment = 'acting' and random_pool) and not exists (select 1 from cur where assignment = 'acting' and not random_pool)
    else
      exists (select 1 from cur where assignment = 'primary' and random_pool) and not exists (select 1 from cur where assignment = 'primary' and not random_pool)
  end;
$$;

-- ---- 3. one handset type per software-only dock
create or replace function public._dock_bay_compat() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare d public.docks; a public.assets;
begin
  if new.asset_id is null then return new; end if;
  select * into d from public.docks where id = new.dock_id;
  select * into a from public.assets where id = new.asset_id;
  if a.facility_id is distinct from d.facility_id then raise exception 'That phone belongs to a different facility'; end if;
  if d.model <> 'generic' and a.handset_type is distinct from d.model then
    raise exception 'That phone (%) is not compatible with this % dock', coalesce(a.handset_type, 'handset type not set'), upper(d.model);
  end if;
  if d.model = 'generic' then
    perform pg_advisory_xact_lock(hashtextextended('assettap:dockbays:' || d.id::text, 0));
    if exists (select 1 from public.dock_bays b join public.assets o on o.id = b.asset_id
                where b.dock_id = d.id and b.bay_no <> new.bay_no and o.handset_type is distinct from a.handset_type) then
      raise exception 'That phone has a different handset type from the other phones in this dock. A dock holds one handset type only';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.dock_phone_set_type(p_asset uuid, p_type text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a public.assets; f public.facilities; d record;
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  if p_type is not null and p_type not in ('dect', 'android') then raise exception 'Choose DECT or Android'; end if;
  select dd.id, dd.name, dd.model into d from public.dock_bays b join public.docks dd on dd.id = b.dock_id where b.asset_id = a.id;
  if d.model is not null and d.model <> 'generic' and p_type is distinct from d.model then
    raise exception 'This phone is in the % dock %. Take it out of its compartment first.', upper(d.model), d.name;
  end if;
  if d.model = 'generic' and exists (select 1 from public.dock_bays b join public.assets o on o.id = b.asset_id
                                     where b.dock_id = d.id and o.id <> a.id and o.handset_type is distinct from p_type) then
    raise exception 'This phone is in the dock %, which holds one handset type only. Take it out of its compartment first.', d.name;
  end if;
  update public.assets set handset_type = p_type, updated_at = now() where id = a.id;
  perform public._audit(f.org_id, f.id, 'dock_phone_changed', a.id, left(a.name || ': handset type ' || coalesce(a.handset_type, 'none') || ' to ' || coalesce(p_type, 'none'), 190));
  return jsonb_build_object('ok', true, 'changed', a.handset_type is distinct from p_type);
end;
$$;


-- the hardware page also needs to know whether a dock is in secured use
create or replace function public.dock_hardware_overview(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  return jsonb_build_object(
    'setup_required', f.phones_require_setup,
    'fresh_seconds', f.telemetry_fresh_seconds,
    'docks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'model', d.model, 'capacity', d.bay_capacity, 'secured', d.secured_at is not null,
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

revoke all on function public._dock_mark_secured(), public._asset_secured(uuid), public._asset_controller(uuid), public._staff_random_eligible(uuid, timestamptz),
  public._dock_bay_compat(), public.dock_unsecure(uuid, text), public.dock_phone_set_type(uuid, text), public.dock_hardware_overview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.dock_unsecure(uuid, text), public.dock_phone_set_type(uuid, text), public.dock_hardware_overview(uuid) to authenticated;
