-- AssetTap Wave B / M2.1: role-based access control (additive, forward-only).
-- Roles: owner, org_admin, facility_manager, viewer. owner and org_admin apply to the whole organisation;
-- facility_manager and viewer only reach facilities they were granted. What each role may do lives in one table
-- (role_permissions) and is checked by _require_permission in every manager function and by row-level security.
-- Staff-facing functions are untouched (service_role only).

create table public.role_permissions (
  role text not null check (role in ('owner', 'org_admin', 'facility_manager', 'viewer')),
  permission text not null,
  primary key (role, permission)
);
insert into public.role_permissions (role, permission) values
  ('owner', 'view'), ('owner', 'view_members'), ('owner', 'view_audit'), ('owner', 'manage_assets'), ('owner', 'manage_staff'),
  ('owner', 'manage_kiosks'), ('owner', 'unlock_pin'), ('owner', 'manage_members'), ('owner', 'manage_billing'), ('owner', 'manage_org'),
  ('org_admin', 'view'), ('org_admin', 'view_members'), ('org_admin', 'view_audit'), ('org_admin', 'manage_assets'), ('org_admin', 'manage_staff'),
  ('org_admin', 'manage_kiosks'), ('org_admin', 'unlock_pin'), ('org_admin', 'manage_members'),
  ('facility_manager', 'view'), ('facility_manager', 'view_audit'), ('facility_manager', 'manage_assets'), ('facility_manager', 'manage_staff'),
  ('facility_manager', 'manage_kiosks'), ('facility_manager', 'unlock_pin'),
  ('viewer', 'view');
alter table public.role_permissions enable row level security;
create policy role_permissions_select on public.role_permissions for select to authenticated using (true);
grant select on public.role_permissions to authenticated;

-- Existing "manager" members had every day-to-day power, which is what org_admin means.
alter table public.memberships drop constraint memberships_role_check;
update public.memberships set role = 'org_admin' where role = 'manager';
alter table public.memberships add constraint memberships_role_check
  check (role in ('owner', 'org_admin', 'facility_manager', 'viewer'));

-- Facility-scoped grants for facility_manager and viewer.
create table public.facility_grants (
  user_id uuid not null,
  org_id uuid not null,
  facility_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, facility_id),
  foreign key (user_id, org_id) references public.memberships (user_id, org_id) on delete cascade,
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index facility_grants_facility_fk on public.facility_grants (facility_id, org_id);
create index facility_grants_member_fk on public.facility_grants (user_id, org_id);
alter table public.facility_grants enable row level security;

-- Helpers for policies and permission checks. SECURITY DEFINER so they can read memberships without recursing
-- through its own policy; uncorrelated, so Postgres evaluates each once per statement instead of once per row.
create function public.my_orgs() returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$ select m.org_id from public.memberships m where m.user_id = (select auth.uid()); $$;

create function public.orgs_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.org_id from public.memberships m
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where m.user_id = (select auth.uid()) and m.role in ('owner', 'org_admin');
$$;

create function public.facilities_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.facility_id from public.facility_grants g
    join public.memberships m on m.user_id = g.user_id and m.org_id = g.org_id
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where g.user_id = (select auth.uid()) and m.role in ('facility_manager', 'viewer');
$$;

create function public._require_permission(p_org uuid, p_facility uuid, p_permission text) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  v_role text;
begin
  if v_user is null or p_org is null or p_permission is null then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  select m.role into v_role from public.memberships m where m.user_id = v_user and m.org_id = p_org;
  if v_role is null or not exists (select 1 from public.role_permissions rp where rp.role = v_role and rp.permission = p_permission) then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  if v_role in ('owner', 'org_admin') then return; end if;
  -- scoped roles: the facility must be named and granted
  if p_facility is null or not exists (
    select 1 from public.facility_grants g where g.user_id = v_user and g.org_id = p_org and g.facility_id = p_facility) then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.my_orgs(), public.orgs_with_permission(text), public.facilities_with_permission(text),
  public._require_permission(uuid, uuid, text) from public, anon, authenticated, service_role;
-- RLS expressions run as the calling role, so it needs EXECUTE on the helpers the policies use.
grant execute on function public.my_orgs(), public.orgs_with_permission(text), public.facilities_with_permission(text) to authenticated;

-- Row-level security: same shape for every facility-scoped table; reads follow the role.
drop policy organizations_select on public.organizations;
drop policy facilities_select on public.facilities;
drop policy memberships_select on public.memberships;
drop policy staff_select on public.staff;
drop policy assets_select on public.assets;
drop policy kiosks_select on public.kiosks;
drop policy custody_select on public.custody;
drop policy asset_events_select on public.asset_events;
drop policy audit_log_select on public.audit_log;

create policy organizations_select on public.organizations for select to authenticated
  using (id in (select public.my_orgs()));
create policy facilities_select on public.facilities for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or id in (select public.facilities_with_permission('view')));
create policy memberships_select on public.memberships for select to authenticated
  using (user_id = (select auth.uid()) or org_id in (select public.orgs_with_permission('view_members')));
create policy facility_grants_select on public.facility_grants for select to authenticated
  using (user_id = (select auth.uid()) or org_id in (select public.orgs_with_permission('view_members')));

create policy staff_select on public.staff for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
create policy assets_select on public.assets for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
create policy kiosks_select on public.kiosks for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
create policy custody_select on public.custody for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
create policy asset_events_select on public.asset_events for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
create policy audit_log_select on public.audit_log for select to authenticated
  using (org_id in (select public.orgs_with_permission('view_audit')) or facility_id in (select public.facilities_with_permission('view_audit')));
grant select on public.facility_grants to authenticated;

-- Audit actions for role changes.
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed'));

-- Manager functions: _require_member becomes _require_permission, naming the facility and the permission.

create or replace function public.create_asset(p_facility_id uuid, p_name text, p_category text default '')
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_fac public.facilities;
  v_asset public.assets;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_assets');
  insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
    values (v_fac.org_id, v_fac.id, trim(p_name), trim(coalesce(p_category, '')),
            public._new_short_code(v_fac.id), public._new_qr_token())
    returning * into v_asset;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, (select auth.uid()), 'created');
  return jsonb_build_object('id', v_asset.id, 'short_code', v_asset.short_code);
end;
$$;

create or replace function public.update_asset(p_asset_id uuid, p_name text, p_category text default '')
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_asset public.assets;
begin
  select * into v_asset from public.assets where id = p_asset_id;            -- read without a lock, authorise first
  perform public._require_permission(v_asset.org_id, v_asset.facility_id, 'manage_assets');
  select * into v_asset from public.assets where id = p_asset_id for update;  -- then lock and re-read the row
  update public.assets set name = trim(p_name), category = trim(coalesce(p_category, '')), updated_at = now()
    where id = v_asset.id;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, (select auth.uid()), 'updated',
            left('Was: ' || v_asset.name || ' / ' || v_asset.category, 200));
end;
$$;

create or replace function public.manager_asset_action(p_asset_id uuid, p_action text, p_note text default null)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_asset public.assets;
  v_open public.custody;
  v_user uuid := (select auth.uid());
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
begin
  select * into v_asset from public.assets where id = p_asset_id;            -- read without a lock, authorise first
  perform public._require_permission(v_asset.org_id, v_asset.facility_id, 'manage_assets');
  select * into v_asset from public.assets where id = p_asset_id for update;  -- then lock and re-read the row

  if p_action = 'resolve_fault' then
    if v_asset.status <> 'faulty' then raise exception 'This item is not marked faulty'; end if;
    update public.assets set status = 'available', updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'fault_resolved', v_note);

  elsif p_action = 'retire' then
    if v_asset.status = 'retired' then raise exception 'This item is already retired'; end if;
    update public.custody set returned_at = now()
      where asset_id = v_asset.id and returned_at is null returning * into v_open;
    update public.assets set status = 'retired', updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_open.staff_id, v_user, 'retired',
              coalesce(v_note, case when v_open.id is not null then 'Retired while checked out' end));

  elsif p_action = 'force_return' then
    if v_asset.status <> 'checked_out' then raise exception 'This item is not checked out'; end if;
    update public.custody set returned_at = now()
      where asset_id = v_asset.id and returned_at is null returning * into v_open;
    update public.assets set status = 'available', updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_open.staff_id, v_user, 'returned',
              coalesce(v_note, 'Returned by a manager'));

  elsif p_action = 'rotate_qr' then
    if v_asset.status = 'retired' then raise exception 'Retired items cannot get a new label'; end if;
    update public.assets set qr_token = public._new_qr_token(), updated_at = now() where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'qr_rotated', v_note);

  else
    raise exception 'Unknown action';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.create_staff(p_facility_id uuid, p_display_name text, p_pin_hash text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_id uuid;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_staff');
  insert into public.staff (org_id, facility_id, display_name, pin_hash)
    values (v_fac.org_id, v_fac.id, trim(p_display_name), p_pin_hash) returning id into v_id;
  perform public._audit(v_fac.org_id, v_fac.id, 'staff_created', v_id, trim(p_display_name));
  return v_id;
end;
$$;

create or replace function public.create_staff_bulk(p_facility_id uuid, p_rows jsonb) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  r record;
  v_id uuid;
  v_constraint text;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_retry jsonb := '[]'::jsonb;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_staff');

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0
     or jsonb_array_length(p_rows) > 500 then
    raise exception 'Import must contain between 1 and 500 people';
  end if;

  for r in
    select * from jsonb_to_recordset(p_rows) as x(employee_ref text, display_name text, pin_hash text)
  loop
    if r.employee_ref is null or r.display_name is null or r.pin_hash is null then
      raise exception 'Every row needs an employee ID, a name and a PIN hash';
    end if;
    begin
      insert into public.staff (org_id, facility_id, display_name, pin_hash, employee_ref)
        values (v_fac.org_id, v_fac.id, trim(r.display_name), r.pin_hash, trim(r.employee_ref))
        returning id into v_id;
      v_created := v_created || jsonb_build_object('employee_ref', trim(r.employee_ref), 'id', v_id);
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'staff_employee_ref_unique' then
        v_skipped := v_skipped || to_jsonb(trim(r.employee_ref));
      elsif v_constraint = 'staff_facility_id_pin_hash_key' then
        v_retry := v_retry || to_jsonb(trim(r.employee_ref));
      else
        raise;
      end if;
    end;
  end loop;

  if jsonb_array_length(v_created) > 0 then
    perform public._audit(v_fac.org_id, v_fac.id, 'staff_bulk_imported', v_fac.id,
      jsonb_array_length(v_created) || ' created, ' || jsonb_array_length(v_skipped) || ' skipped (already existed)');
  end if;
  return jsonb_build_object('created', v_created, 'skipped_existing', v_skipped, 'retry_pin', v_retry);
end;
$$;

create or replace function public.set_staff_pin(p_staff_id uuid, p_pin_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_staff public.staff;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  update public.staff set pin_hash = p_pin_hash where id = v_staff.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'staff_pin_reset', v_staff.id, v_staff.display_name);
end;
$$;

create or replace function public.set_staff_active(p_staff_id uuid, p_active boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_staff public.staff;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  update public.staff set active = p_active where id = v_staff.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id,
    case when p_active then 'staff_reactivated' else 'staff_deactivated' end, v_staff.id, v_staff.display_name);
end;
$$;

create or replace function public.create_kiosk(p_facility_id uuid, p_name text, p_enrol_hash text) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_id uuid;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_kiosks');
  if p_enrol_hash is null or p_enrol_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid enrolment token'; end if;
  insert into public.kiosks (org_id, facility_id, name, enrol_token_hash, enrol_expires_at)
    values (v_fac.org_id, v_fac.id, trim(p_name), p_enrol_hash, now() + interval '24 hours')
    returning id into v_id;
  perform public._audit(v_fac.org_id, v_fac.id, 'kiosk_created', v_id, trim(p_name));
  return v_id;
end;
$$;

create or replace function public.reissue_kiosk_enrolment(p_kiosk_id uuid, p_enrol_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_k public.kiosks;
begin
  select * into v_k from public.kiosks where id = p_kiosk_id;            -- read without a lock, authorise first
  perform public._require_permission(v_k.org_id, v_k.facility_id, 'manage_kiosks');
  select * into v_k from public.kiosks where id = p_kiosk_id for update;  -- then lock and re-read the row
  if p_enrol_hash is null or p_enrol_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid enrolment token'; end if;
  if v_k.revoked_at is not null then raise exception 'This kiosk has been revoked'; end if;
  update public.kiosks
    set enrol_token_hash = p_enrol_hash, enrol_expires_at = now() + interval '24 hours',
        token_hash = null, enrolled_at = null
    where id = v_k.id;
  perform public._audit(v_k.org_id, v_k.facility_id, 'kiosk_link_reissued', v_k.id, v_k.name);
end;
$$;

create or replace function public.revoke_kiosk(p_kiosk_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_k public.kiosks;
begin
  select * into v_k from public.kiosks where id = p_kiosk_id;            -- read without a lock, authorise first
  perform public._require_permission(v_k.org_id, v_k.facility_id, 'manage_kiosks');
  select * into v_k from public.kiosks where id = p_kiosk_id for update;  -- then lock and re-read the row
  update public.kiosks
    set revoked_at = coalesce(revoked_at, now()), token_hash = null, enrol_token_hash = null
    where id = v_k.id;
  perform public._audit(v_k.org_id, v_k.facility_id, 'kiosk_revoked', v_k.id, v_k.name);
end;
$$;

create or replace function public.facility_pin_status(p_facility_id uuid) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_lim jsonb := public._pin_limits();
  v_15 integer;
  v_day integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'view');
  select count(*) filter (where created_at > now() - interval '15 minutes'), count(*)
    into v_15, v_day
    from public.pin_attempts
    where facility_id = v_fac.id and not success and cleared_at is null
      and created_at > now() - interval '24 hours';
  return jsonb_build_object('failed_15m', v_15, 'failed_24h', v_day,
    'locked', v_15 >= (v_lim->>'fac_15m')::int or v_day >= (v_lim->>'fac_24h')::int);
end;
$$;

create or replace function public.clear_pin_lockout(p_facility_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_n integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'unlock_pin');
  update public.pin_attempts set cleared_at = now()
    where facility_id = v_fac.id and not success and cleared_at is null;
  get diagnostics v_n = row_count;
  perform public._audit(v_fac.org_id, v_fac.id, 'pin_lockout_cleared', v_fac.id, v_n || ' failed attempts cleared');
end;
$$;


-- What the signed-in person may do in this organisation and facility (for the interface; the database enforces it regardless).
create function public.my_permissions(p_org uuid, p_facility uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(rp.permission order by rp.permission), '{}')
    from public.memberships m
    join public.role_permissions rp on rp.role = m.role
   where m.user_id = (select auth.uid()) and m.org_id = p_org
     and (m.role in ('owner', 'org_admin') or exists (
           select 1 from public.facility_grants g
            where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility));
$$;
revoke all on function public.my_permissions(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_permissions(uuid, uuid) to authenticated;


-- Membership administration. Only owners can create or remove owners and org_admins; nobody changes their own role.
create function public.set_member_role(p_org uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_caller uuid := (select auth.uid());
  v_caller_role text;
  v_old text;
begin
  perform public._require_permission(p_org, null, 'manage_members');
  if p_role is null or p_role not in ('owner', 'org_admin', 'facility_manager', 'viewer') then raise exception 'Unknown role'; end if;
  if p_user = v_caller then raise exception 'You can''t change your own role'; end if;
  select role into v_caller_role from public.memberships where user_id = v_caller and org_id = p_org;
  select role into v_old from public.memberships where user_id = p_user and org_id = p_org for update;
  if v_old is null then raise exception 'That person is not a member of this organisation'; end if;
  if (p_role in ('owner', 'org_admin') or v_old in ('owner', 'org_admin')) and v_caller_role <> 'owner' then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  update public.memberships set role = p_role where user_id = p_user and org_id = p_org;
  perform public._audit(p_org, null, 'member_role_changed', p_user, v_old || ' to ' || p_role);
end;
$$;

create function public.set_facility_grant(p_org uuid, p_user uuid, p_facility uuid, p_granted boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_fac public.facilities;
begin
  perform public._require_permission(p_org, null, 'manage_members');
  select * into v_fac from public.facilities where id = p_facility and org_id = p_org;
  if v_fac.id is null then raise exception 'Unknown facility'; end if;
  select role into v_role from public.memberships where user_id = p_user and org_id = p_org;
  if v_role is null then raise exception 'That person is not a member of this organisation'; end if;
  if v_role in ('owner', 'org_admin') then raise exception 'That person already has access to every facility'; end if;
  if p_granted then
    insert into public.facility_grants (user_id, org_id, facility_id) values (p_user, p_org, p_facility) on conflict do nothing;
  else
    delete from public.facility_grants where user_id = p_user and facility_id = p_facility;
  end if;
  perform public._audit(p_org, p_facility, 'facility_grant_changed', p_user, case when p_granted then 'granted' else 'removed' end);
end;
$$;
revoke all on function public.set_member_role(uuid, uuid, text), public.set_facility_grant(uuid, uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_member_role(uuid, uuid, text), public.set_facility_grant(uuid, uuid, uuid, boolean) to authenticated;
