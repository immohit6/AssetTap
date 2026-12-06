-- AssetTap Dock stations (additive). A kiosk tablet can be tied to one dock (a "station"). Automatic allocation at that kiosk only offers phones that
-- sit in that dock's compartments. A manager-authorised temporary assignment is the one explicit way to be given a phone from another station.
-- Kiosks with no station behave as before (facility-wide).

alter table public.kiosks add column dock_id uuid;
alter table public.kiosks add foreign key (dock_id, facility_id) references public.docks (id, facility_id) on delete set null (dock_id);
create index kiosks_dock_fk on public.kiosks (dock_id, facility_id);

create or replace function public._allocate_phone(p_staff uuid, p_now timestamptz)
returns table (asset_id uuid, policy text, pool_id uuid, fail_code text)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  r record;
  v_has_dedicated boolean;
  v_eligible boolean := false;
  v_random boolean := public._staff_random_eligible(p_staff, p_now);
  v_dock uuid := nullif(current_setting('assettap.station_dock', true), '')::uuid;   -- set by the kiosk's station, if it has one
begin
  select * into s from public.staff where id = p_staff;

  -- 1. a manager-authorised temporary assignment
  for r in select t.asset_id from public.allocation_temp t join public.assets a on a.id = t.asset_id
            where t.staff_id = p_staff and t.revoked_at is null and t.starts_at <= p_now and p_now < t.ends_at and a.facility_id = s.facility_id
            order by t.created_at loop
    v_eligible := true;
    perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
    if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
      return query select r.asset_id, 'temporary'::text, null::uuid, null::text; return;
    end if;
  end loop;

  -- 2-4. dedicated to this person, then to a role they hold now. Never replaced by a random phone.
  select exists (select 1 from public._dock_candidates(p_staff, p_now)) into v_has_dedicated;
  if v_has_dedicated then
    for r in select c.asset_id, c.policy from public._dock_candidates(p_staff, p_now) c join public.assets a on a.id = c.asset_id
              where v_dock is null or exists (select 1 from public.dock_bays b where b.asset_id = c.asset_id and b.dock_id = v_dock)
              order by c.tier, a.name loop
      perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
      if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
        return query select r.asset_id, r.policy, null::uuid, null::text; return;
      end if;
    end loop;
    if v_dock is not null and not exists (select 1 from public._dock_candidates(p_staff, p_now) c join public.dock_bays b on b.asset_id = c.asset_id and b.dock_id = v_dock) then
      return query select null::uuid, null::text, null::uuid, 'other_station'::text; return;
    end if;
    return query select null::uuid, null::text, null::uuid, 'dedicated_unavailable'::text; return;
  end if;

  -- 5. random pool: random-eligible staff only
  if not v_random then
    return query select null::uuid, null::text, null::uuid, 'not_configured'::text; return;
  end if;
  for r in select al.asset_id, p.id as pool_id, p.is_open
             from public.asset_allocations al join public.allocation_pools p on p.id = al.pool_id and p.active
            where al.mode = 'pool' and al.facility_id = s.facility_id
              and (v_dock is null or exists (select 1 from public.dock_bays b where b.asset_id = al.asset_id and b.dock_id = v_dock))
              and (p.is_open or exists (select 1 from public.pool_roles pr where pr.pool_id = p.id
                                         and pr.role_id in (select rn.role_id from public._staff_roles_now(p_staff, p_now) rn)))
            order by p.is_open, random() loop
    v_eligible := true;
    perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
    if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
      return query select r.asset_id, case when r.is_open then 'general_pool' else 'shared_pool' end, r.pool_id, null::text; return;
    end if;
  end loop;
  return query select null::uuid, null::text, null::uuid, case when v_eligible then 'no_phone_available' else 'not_configured' end;
end;
$$;


-- The station travels to the allocator as a transaction-local setting, set from the kiosk the request came from. Nothing the browser sends is trusted.
alter function public._dock_action(text, text, text, text, text, uuid, uuid) rename to _dock_action_core;
create function public._dock_action(p_action text, p_ref text, p_hash text, p_idem text, p_source text, p_kiosk uuid, p_asset uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_dock uuid;
  v jsonb;
begin
  select k.dock_id into v_dock from public.kiosks k where k.id = p_kiosk and k.revoked_at is null;
  perform set_config('assettap.station_dock', coalesce(v_dock::text, ''), true);
  if p_action = 'reserve_phone' and p_asset is not null and v_dock is not null
     and not exists (select 1 from public.dock_bays b where b.asset_id = p_asset and b.dock_id = v_dock)
     and not exists (select 1 from public.allocation_temp t where t.asset_id = p_asset and t.revoked_at is null and t.starts_at <= clock_timestamp() and clock_timestamp() < t.ends_at) then
    perform set_config('assettap.station_dock', '', true);
    return public._fail('other_station', 'That phone belongs to a different station.');
  end if;
  v := public._dock_action_core(p_action, p_ref, p_hash, p_idem, p_source, p_kiosk, p_asset);
  perform set_config('assettap.station_dock', '', true);
  if v->>'code' = 'other_station' then
    v := public._fail('other_station', 'Your phone belongs to a different station. Please go to your station, or ask your manager.');
  end if;
  return v;
end;
$$;

-- Managers tie a kiosk tablet to a dock, or clear it.
create function public.dock_kiosk_station_set(p_kiosk uuid, p_dock uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  k public.kiosks;
  f public.facilities;
  d public.docks;
begin
  select * into k from public.kiosks where id = p_kiosk;
  f := public._dock_fac(k.facility_id);
  if p_dock is not null then
    select * into d from public.docks where id = p_dock and facility_id = f.id;
    if d.id is null or not d.active then raise exception 'That dock is not available at this facility'; end if;
  end if;
  update public.kiosks set dock_id = p_dock where id = k.id;
  perform public._audit(f.org_id, f.id, 'dock_settings_changed', null, left('Kiosk ' || k.name || ' set to station ' || coalesce(d.name, '(none)'), 190));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public._allocate_phone(uuid, timestamptz), public._dock_action_core(text, text, text, text, text, uuid, uuid),
  public._dock_action(text, text, text, text, text, uuid, uuid), public.dock_kiosk_station_set(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.dock_kiosk_station_set(uuid, uuid) to authenticated;
