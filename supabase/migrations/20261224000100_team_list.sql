-- Team screen: lets people with the manage_members permission see who has a manager account in their organisation
-- (e-mail, role, and which facilities each person can reach). Read-only; role and facility changes use the existing
-- set_member_role and set_facility_grant functions, which already re-check the caller and write the audit log.
create function public.list_team(p_org uuid)
returns table (user_id uuid, email text, role text, facility_ids uuid[], is_you boolean)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, null, 'manage_members');
  return query
    select m.user_id, u.email::text, m.role,
           coalesce((select array_agg(g.facility_id order by g.facility_id) from public.facility_grants g
                      where g.user_id = m.user_id and g.org_id = m.org_id), '{}'::uuid[]),
           m.user_id = (select auth.uid())
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.org_id = p_org
     order by m.role, u.email;
end;
$$;
revoke all on function public.list_team(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_team(uuid) to authenticated;
