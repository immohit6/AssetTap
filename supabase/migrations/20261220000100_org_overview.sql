-- AssetTap Phase 4 / M4.2: one-screen overview across the facilities a manager can see (additive, read only).
-- Owners and administrators see every facility; facility managers and viewers see only the facilities they were granted.
-- Counts only (no names of people, no equipment names), so it is safe on a wall screen or in a report.

create function public.org_overview(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if p_org not in (select public.my_orgs()) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row order by row ->> 'name') from (
      select jsonb_build_object(
        'facility_id', f.id, 'name', f.name, 'timezone', f.timezone,
        'available', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'available'),
        'checked_out', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'checked_out'),
        'faulty', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'faulty'),
        'missing', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'missing'),
        'overdue', (select count(*) from public.custody c
                     where c.facility_id = f.id and c.returned_at is null
                       and now() >= coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) + make_interval(mins => f.grace_minutes)),
        'staff', (select count(*) from public.staff s where s.facility_id = f.id and s.active),
        'inspections_due', (select count(*) from public.maintenance_plans m where m.facility_id = f.id and m.active and m.next_due_at <= now())
      ) as row
      from public.facilities f
      where f.org_id = p_org
        and (p_org in (select public.orgs_with_permission('view')) or f.id in (select public.facilities_with_permission('view')))
    ) q), '[]'::jsonb);
end;
$$;
revoke all on function public.org_overview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.org_overview(uuid) to authenticated;
