-- AssetTap Phase 2 / M2.3: manager two-step sign-in (TOTP) enforced in the database (additive).
-- Supabase Auth issues each sign-in an "assurance level": aal1 (password only) or aal2 (password plus authenticator code).
-- Rule: a manager who has a VERIFIED authenticator factor can only use manager functions, and only see manager data,
-- on an aal2 session. A manager with no factor is unaffected here (the app makes owners and administrators enrol).
-- This closes the gap where someone holding only a stolen password could skip the app and call the database directly.
-- Staff-facing functions (service_role) are untouched.

create function public._mfa_ok() returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select
    not exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified')
    or coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
$$;
revoke all on function public._mfa_ok() from public, anon, authenticated, service_role;

create or replace function public.my_orgs() returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$ select m.org_id from public.memberships m where m.user_id = (select auth.uid()) and public._mfa_ok(); $$;

create or replace function public.orgs_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.org_id from public.memberships m
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where m.user_id = (select auth.uid()) and m.role in ('owner', 'org_admin') and public._mfa_ok();
$$;

create or replace function public.facilities_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.facility_id from public.facility_grants g
    join public.memberships m on m.user_id = g.user_id and m.org_id = g.org_id
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where g.user_id = (select auth.uid()) and m.role in ('facility_manager', 'viewer') and public._mfa_ok();
$$;

create or replace function public._require_permission(p_org uuid, p_facility uuid, p_permission text) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  v_role text;
begin
  if v_user is null or p_org is null or p_permission is null then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if not public._mfa_ok() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  select m.role into v_role from public.memberships m where m.user_id = v_user and m.org_id = p_org;
  if v_role is null or not exists (select 1 from public.role_permissions rp where rp.role = v_role and rp.permission = p_permission) then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if v_role in ('owner', 'org_admin') then return; end if;
  if p_facility is null or not exists (
    select 1 from public.facility_grants g where g.user_id = v_user and g.org_id = p_org and g.facility_id = p_facility) then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.my_permissions(p_org uuid, p_facility uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(rp.permission order by rp.permission), '{}')
    from public.memberships m
    join public.role_permissions rp on rp.role = m.role
   where m.user_id = (select auth.uid()) and m.org_id = p_org and public._mfa_ok()
     and (m.role in ('owner', 'org_admin') or exists (
           select 1 from public.facility_grants g
            where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility));
$$;
