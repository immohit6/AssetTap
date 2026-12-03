-- Platform operations are called by server code after checking the verified owner's user ID.
-- Keep the existing rule that app roles have no direct access to these tables.
create table public.public_site_settings (
  id boolean primary key default true check (id),
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now()
);

create table public.platform_admin_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  action text not null check (action in ('website_updated', 'facility_updated', 'manager_added', 'manager_removed')),
  facility_id uuid,
  manager_id uuid,
  created_at timestamptz not null default now()
);

alter table public.public_site_settings enable row level security;
alter table public.platform_admin_log enable row level security;
revoke all on public.public_site_settings, public.platform_admin_log from public, anon, authenticated, service_role;

create function public.platform_get_site_settings() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select settings from public.public_site_settings where id;
$$;

create function public.platform_save_site_settings(p_actor_id uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.public_site_settings (id, settings) values (true, p_settings)
    on conflict (id) do update set settings = excluded.settings, updated_at = now();
  insert into public.platform_admin_log (actor_id, action) values (p_actor_id, 'website_updated');
end;
$$;

create function public.platform_list_facilities(p_search text, p_offset integer) returns table (
  id uuid, name text, organization text, timezone text, overdue_hours integer, managers jsonb
)
language sql stable security definer set search_path = ''
as $$
  select f.id, f.name, o.name, f.timezone, f.overdue_hours, coalesce((
    select jsonb_agg(jsonb_build_object('id', m.user_id, 'email', u.email, 'role', m.role)
      order by m.role desc, u.email, m.user_id)
    from public.memberships m join auth.users u on u.id = m.user_id
    where m.org_id = f.org_id
  ), '[]'::jsonb)
  from public.facilities f
  join public.organizations o on o.id = f.org_id
  where strpos(lower(f.name), lower(trim(p_search))) > 0
     or strpos(lower(o.name), lower(trim(p_search))) > 0
     or trim(p_search) = ''
  order by f.name, f.id
  limit 26 offset greatest(p_offset, 0);
$$;

create function public.platform_update_facility(
  p_actor_id uuid, p_facility_id uuid, p_name text, p_timezone text, p_overdue_hours integer
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'Unknown time zone';
  end if;
  update public.facilities set name = trim(p_name), timezone = p_timezone, overdue_hours = p_overdue_hours
    where id = p_facility_id;
  if not found then raise exception 'Facility not found'; end if;
  insert into public.platform_admin_log (actor_id, action, facility_id)
    values (p_actor_id, 'facility_updated', p_facility_id);
end;
$$;

-- Onboarding and platform assignment both require an account without another organisation.
-- Take the same transaction lock before checking membership in either entry point.
create or replace function public.create_organization_with_facility(
  p_org_name text, p_facility_name text,
  p_timezone text default 'Australia/Melbourne', p_overdue_hours integer default 12
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_fac uuid;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 127891));
  if exists (select 1 from public.memberships where user_id = v_user) then
    raise exception 'You already belong to an organisation';
  end if;
  if p_timezone not in (select name from pg_catalog.pg_timezone_names) then
    raise exception 'Unknown time zone';
  end if;
  insert into public.organizations (name) values (trim(p_org_name)) returning id into v_org;
  insert into public.memberships (user_id, org_id, role) values (v_user, v_org, 'owner');
  insert into public.facilities (org_id, name, timezone, overdue_hours)
    values (v_org, trim(p_facility_name), p_timezone, p_overdue_hours) returning id into v_fac;
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;

create function public.platform_add_manager(p_actor_id uuid, p_facility_id uuid, p_email text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
  v_manager uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility_id;
  if v_org is null then raise exception 'Facility not found'; end if;
  select id into strict v_manager from auth.users where lower(email) = lower(trim(p_email))
    and email_confirmed_at is not null;
  perform pg_advisory_xact_lock(hashtextextended(v_manager::text, 127891));
  if exists (select 1 from public.memberships where user_id = v_manager and org_id <> v_org) then
    raise exception 'This account already belongs to another organisation';
  end if;
  insert into public.memberships (user_id, org_id, role) values (v_manager, v_org, 'manager')
    on conflict (user_id, org_id) do nothing;
  if not found then return false; end if;
  insert into public.platform_admin_log (actor_id, action, facility_id, manager_id)
    values (p_actor_id, 'manager_added', p_facility_id, v_manager);
  return true;
exception
  when no_data_found then raise exception 'This manager must create and confirm an account first';
  when too_many_rows then raise exception 'This email matches more than one account';
end;
$$;

create function public.platform_remove_manager(p_actor_id uuid, p_facility_id uuid, p_manager_id uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_manager_id::text, 127891));
  delete from public.memberships m using public.facilities f
    where f.id = p_facility_id and m.org_id = f.org_id and m.user_id = p_manager_id and m.role = 'manager';
  if not found then return false; end if;
  insert into public.platform_admin_log (actor_id, action, facility_id, manager_id)
    values (p_actor_id, 'manager_removed', p_facility_id, p_manager_id);
  return true;
end;
$$;

revoke all on function
  public.platform_get_site_settings(), public.platform_save_site_settings(uuid, jsonb),
  public.platform_list_facilities(text, integer), public.platform_update_facility(uuid, uuid, text, text, integer),
  public.platform_add_manager(uuid, uuid, text), public.platform_remove_manager(uuid, uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.platform_get_site_settings(), public.platform_save_site_settings(uuid, jsonb),
  public.platform_list_facilities(text, integer), public.platform_update_facility(uuid, uuid, text, text, integer),
  public.platform_add_manager(uuid, uuid, text), public.platform_remove_manager(uuid, uuid, uuid)
to service_role;
