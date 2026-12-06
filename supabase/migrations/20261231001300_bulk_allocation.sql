-- Bulk phone allocation by designation (new features brief, feature 2).
--  * Every organisation has the standard aged-care designations from the start (before, they appeared only once someone
--    opened Equipment allocation), so a staff import with a Designation column works on day one.
--  * Managers can allocate many phones in one step: dedicated to one or more designations (for example RN, EN, Team Leader),
--    or into a pool (for example the PCA pool), or back to "not managed". All or nothing; each phone is audited as before.
-- Enforcement is unchanged and already in the database: PCAs (the only random-pool designation) may take any phone in a
-- PCA pool; every other designation must use a phone allocated to it; anyone else is refused at collection.

select public._install_job_roles(o.id) from public.organizations o;

create function public._org_install_roles() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public._install_job_roles(new.id);
  return null;
end;
$$;
revoke all on function public._org_install_roles() from public, anon, authenticated, service_role;
create trigger organizations_install_roles after insert on public.organizations for each row execute function public._org_install_roles();

-- p_role_keys: designation keys or labels (as in the import), used for dedicated/restricted. p_pool: for pool.
create function public.dock_allocation_set_bulk(p_facility uuid, p_assets uuid[], p_mode text, p_pool uuid, p_role_keys text[], p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  v_roles uuid[] := '{}';
  v_key text;
  v_role uuid;
  v_asset uuid;
  n integer := 0;
  v_held integer := 0;
  r jsonb;
begin
  if p_assets is null or cardinality(p_assets) not between 1 and 200 then raise exception 'Choose between 1 and 200 phones'; end if;
  if (select count(distinct x) from unnest(p_assets) x) <> cardinality(p_assets) then raise exception 'Each phone can be chosen once'; end if;
  if exists (select 1 from unnest(p_assets) x where not exists (select 1 from public.assets a where a.id = x and a.facility_id = f.id)) then
    raise exception 'Choose phones from this facility';
  end if;
  if p_mode in ('dedicated', 'restricted') then
    foreach v_key in array coalesce(p_role_keys, '{}') loop
      v_role := public._role_by_name(f.org_id, v_key);
      if v_role is null then raise exception 'Designation "%" is not recognised', left(v_key, 40); end if;
      v_roles := v_roles || v_role;
    end loop;
  end if;
  foreach v_asset in array p_assets loop
    r := public.dock_allocation_set(v_asset, p_mode, p_pool, null, v_roles, '{}'::uuid[], coalesce(nullif(btrim(p_reason), ''), 'bulk allocation'));
    n := n + 1;
    if coalesce((r->>'held_by_someone')::boolean, false) then v_held := v_held + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'changed', n, 'currently_held', v_held);
end;
$$;
revoke all on function public.dock_allocation_set_bulk(uuid, uuid[], text, uuid, text[], text) from public, anon, authenticated, service_role;
grant execute on function public.dock_allocation_set_bulk(uuid, uuid[], text, uuid, text[], text) to authenticated;
