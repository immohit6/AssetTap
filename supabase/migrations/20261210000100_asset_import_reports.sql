-- AssetTap Wave D / M3.8 and M3.9: asset import, search indexes and usage reports (additive).

-- ------------------------------------------------------------- M3.8

-- Fast paging and search of a facility's equipment, even at thousands of items.
create index assets_facility_name_idx on public.assets (facility_id, lower(name), id);
create index assets_facility_status_idx on public.assets (facility_id, status);

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported'));

-- p_rows: [{ "name": "Ward phone 1", "category": "Phone" }, ...]  (1 to 500)
-- An item whose name and category already exist in this facility (any letter case, not retired) is skipped, so
-- uploading the same file twice is safe. Returns { created: n, skipped: n }.
create function public.create_assets_bulk(p_facility_id uuid, p_rows jsonb) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_fac public.facilities;
  v_row jsonb;
  v_name text;
  v_cat text;
  v_asset public.assets;
  v_created integer := 0;
  v_skipped integer := 0;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_assets');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Import must contain between 1 and 500 items';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_name := trim(coalesce(v_row->>'name', ''));
    v_cat := trim(coalesce(v_row->>'category', ''));
    if char_length(v_name) not between 1 and 120 then raise exception 'Invalid item name in file'; end if;
    if char_length(v_cat) > 60 then raise exception 'Invalid category in file'; end if;
    if v_name ~ '[[:cntrl:]]' or v_cat ~ '[[:cntrl:]]' then raise exception 'Invalid characters in file'; end if;
    if exists (select 1 from public.assets a where a.facility_id = v_fac.id and a.status <> 'retired' and lower(a.name) = lower(v_name) and lower(a.category) = lower(v_cat)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
      values (v_fac.org_id, v_fac.id, v_name, v_cat, public._new_short_code(v_fac.id), public._new_qr_token())
      returning * into v_asset;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, (select auth.uid()), 'created');
    v_created := v_created + 1;
  end loop;
  perform public._audit(v_fac.org_id, v_fac.id, 'assets_bulk_imported', v_fac.id, v_created || ' added, ' || v_skipped || ' skipped');
  return jsonb_build_object('created', v_created, 'skipped', v_skipped);
end;
$$;
revoke all on function public.create_assets_bulk(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_assets_bulk(uuid, jsonb) to authenticated;

-- ------------------------------------------------------------- M3.9

-- Usage report for one facility over [p_from, p_to). Everything is worked out in the facility's own time zone.
--   by_asset: collections (staff collecting; hand-overs are not counted again), hours out inside the window, last collection
--   by_day:   local calendar day -> collections and hours out that day (days are real 23/24/25-hour days)
--   by_shift: collections by the shift they happened in ("No shift" when none covers the moment)
create function public.utilisation_report(p_facility_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_asset jsonb;
  v_day jsonb;
  v_shift jsonb;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'view');
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'Choose a date range of up to 400 days';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'asset_id', a.id, 'name', a.name, 'category', a.category, 'status', a.status,
           'collections', coalesce(col.n, 0), 'hours_out', round(coalesce(h.hrs, 0)::numeric, 2), 'last_collected_at', col.last_at)
           order by a.name, a.id), '[]'::jsonb)
    into v_asset
    from public.assets a
    left join lateral (
      select count(*)::int n, max(e.created_at) last_at from public.asset_events e
       where e.asset_id = a.id and e.type = 'collected' and e.created_at >= p_from and e.created_at < p_to) col on true
    left join lateral (
      select sum(extract(epoch from (least(coalesce(c.returned_at, p_to), p_to) - greatest(c.checked_out_at, p_from))) / 3600.0) hrs
        from public.custody c
       where c.asset_id = a.id and c.checked_out_at < p_to and coalesce(c.returned_at, p_to) > p_from) h on true
   where a.facility_id = v_fac.id and a.status <> 'retired';

  with days as (
    select d::date as day from generate_series((p_from at time zone v_fac.timezone)::date::timestamp, ((p_to - interval '1 microsecond') at time zone v_fac.timezone)::date::timestamp, interval '1 day') d
  )
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'collections', coalesce(col.n, 0), 'hours_out', round(coalesce(h.hrs, 0)::numeric, 2)) order by d.day), '[]'::jsonb)
    into v_day
    from days d
    left join lateral (
      select count(*)::int n from public.asset_events e
       where e.facility_id = v_fac.id and e.type = 'collected' and e.created_at >= p_from and e.created_at < p_to
         and (e.created_at at time zone v_fac.timezone)::date = d.day) col on true
    left join lateral (
      select sum(extract(epoch from (
               least(coalesce(c.returned_at, p_to), p_to, ((d.day + 1)::timestamp at time zone v_fac.timezone))
             - greatest(c.checked_out_at, p_from, (d.day::timestamp at time zone v_fac.timezone)))) / 3600.0) hrs
        from public.custody c
       where c.facility_id = v_fac.id
         and c.checked_out_at < least(p_to, ((d.day + 1)::timestamp at time zone v_fac.timezone))
         and coalesce(c.returned_at, p_to) > greatest(p_from, (d.day::timestamp at time zone v_fac.timezone))) h on true;

  with col as (
    select (e.created_at at time zone v_fac.timezone)::time as t from public.asset_events e
     where e.facility_id = v_fac.id and e.type = 'collected' and e.created_at >= p_from and e.created_at < p_to
  ), tagged as (
    select coalesce((select s.name from public.shifts s
                      where s.facility_id = v_fac.id
                        and (case when s.starts_at < s.ends_at then col.t >= s.starts_at and col.t < s.ends_at else col.t >= s.starts_at or col.t < s.ends_at end)
                      order by s.starts_at limit 1), 'No shift') as shift
      from col
  )
  select coalesce(jsonb_agg(jsonb_build_object('shift', x.shift, 'collections', x.n) order by x.shift), '[]'::jsonb)
    into v_shift from (select shift, count(*)::int n from tagged group by shift) x;

  return jsonb_build_object('timezone', v_fac.timezone, 'by_asset', v_asset, 'by_day', v_day, 'by_shift', v_shift);
end;
$$;
revoke all on function public.utilisation_report(uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.utilisation_report(uuid, timestamptz, timestamptz) to authenticated;
