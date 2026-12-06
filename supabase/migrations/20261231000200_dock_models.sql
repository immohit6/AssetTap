-- AssetTap Dock models (additive): a dock has a model (DECT, Android, or the legacy "generic"), a phone has a handset type, and a phone can only be
-- placed in a compartment of a dock whose model matches. Enforced by a trigger on the compartment table, so no code path can bypass it.
-- Capacity is not hard-coded to six: a dock holds 1 to 48 compartments, the same limit the manager screen and the database both apply.

alter table public.assets add column handset_type text check (handset_type is null or handset_type in ('dect', 'android'));
alter table public.docks add column model text not null default 'generic' check (model in ('dect', 'android', 'generic'));

create function public._dock_bay_compat() returns trigger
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
  return new;
end;
$$;
create trigger dock_bays_compat before insert or update of asset_id on public.dock_bays for each row execute function public._dock_bay_compat();

-- Register a dock of a given model. (The 3-argument dock_create from the first release stays and makes a "generic" dock.)
create function public.dock_create(p_facility uuid, p_name text, p_capacity integer, p_model text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  d public.docks;
  v_name text := public._dock_clean(p_name, 60, 'a dock name');
begin
  if p_model is null or p_model not in ('dect', 'android') then raise exception 'Choose AssetTap Dock DECT or AssetTap Dock Android'; end if;
  if p_capacity is null or p_capacity not between 1 and 48 then raise exception 'A dock holds between 1 and 48 compartments'; end if;
  if exists (select 1 from public.docks x where x.facility_id = f.id and x.active and lower(x.name) = lower(v_name)) then raise exception 'A dock with that name already exists'; end if;
  insert into public.docks (org_id, facility_id, name, bay_capacity, model) values (f.org_id, f.id, v_name, p_capacity, p_model) returning * into d;
  insert into public.dock_bays (dock_id, bay_no) select d.id, g from generate_series(1, p_capacity) g;
  perform public._audit(f.org_id, f.id, 'dock_created', d.id, left('Dock ' || v_name || ' (' || upper(p_model) || ') with ' || p_capacity || ' compartments', 190));
  return jsonb_build_object('ok', true, 'id', d.id);
end;
$$;

-- Set which kind of handset a phone is. Refused if it would make a phone sit in a dock of the other model.
create function public.dock_phone_set_type(p_asset uuid, p_type text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a public.assets; f public.facilities; d record;
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  if p_type is not null and p_type not in ('dect', 'android') then raise exception 'Choose DECT or Android'; end if;
  select dd.name, dd.model into d from public.dock_bays b join public.docks dd on dd.id = b.dock_id where b.asset_id = a.id;
  if d.model is not null and d.model <> 'generic' and p_type is distinct from d.model then
    raise exception 'This phone is in the % dock %. Take it out of its compartment first.', upper(d.model), d.name;
  end if;
  update public.assets set handset_type = p_type, updated_at = now() where id = a.id;
  perform public._audit(f.org_id, f.id, 'dock_phone_changed', a.id, left(a.name || ': handset type ' || coalesce(a.handset_type, 'none') || ' to ' || coalesce(p_type, 'none'), 190));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public._dock_bay_compat(), public.dock_create(uuid, text, integer, text), public.dock_phone_set_type(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.dock_create(uuid, text, integer, text), public.dock_phone_set_type(uuid, text) to authenticated;
