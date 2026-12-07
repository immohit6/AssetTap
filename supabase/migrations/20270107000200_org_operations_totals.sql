-- Stage 7, part 2: organisation-wide operations totals (D-073). Owners and administrators only (the same people who already see every facility
-- on the "All facilities" page). Returns one operations report per facility, with each facility's own days and time zone, so nothing is mixed up.
-- Read-only, aggregate counts only: no names, no individual records. Detail access stays facility by facility through the existing permissions.

create function public.org_operations_totals(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_out jsonb := '[]'::jsonb; f record;
begin
  perform public._require_permission(p_org, null, 'view');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 399 then raise exception 'Choose a date range of up to 400 days'; end if;
  for f in select id, name, timezone from public.facilities where org_id = p_org and archived_at is null order by name, id loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('facility_id', f.id, 'name', f.name,
      'report', public.operations_report(f.id, (p_from::timestamp) at time zone f.timezone, ((p_to + 1)::timestamp) at time zone f.timezone)));
  end loop;
  return v_out;
end;
$$;
grant execute on function public.org_operations_totals(uuid, date, date) to authenticated;
revoke all on function public.org_operations_totals(uuid, date, date) from public, anon;
