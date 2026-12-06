-- AssetTap Phase 4 / M4.1: several facilities per organisation (additive).
-- Owners and administrators can add and edit facilities. A person who works at more than one facility is ONE person
-- (one Employee ID, one PIN) with one staff row per facility, added by an authorised manager of both facilities.
-- Facility managers and viewers still only reach the facilities they were granted (unchanged).

insert into public.role_permissions (role, permission) values ('owner', 'manage_facilities'), ('org_admin', 'manage_facilities');

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned'));

create function public.create_facility(p_org uuid, p_name text, p_timezone text) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_id uuid;
begin
  perform public._require_permission(p_org, null, 'manage_facilities');
  if char_length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]]' then raise exception 'Give the facility a name of up to 120 characters'; end if;
  if p_timezone is null or p_timezone not in (select name from pg_timezone_names) then raise exception 'Unknown time zone'; end if;
  if (select count(*) from public.facilities where org_id = p_org) >= 100 then raise exception 'An organisation can have up to 100 facilities'; end if;
  insert into public.facilities (org_id, name, timezone) values (p_org, v_name, p_timezone) returning id into v_id;
  perform public._audit(p_org, v_id, 'facility_created', v_id, left(v_name, 120) || ', ' || p_timezone);
  return v_id;
end;
$$;

-- Renaming and changing the time zone. New collections use the new zone; equipment already out keeps its due time.
create function public.update_facility(p_facility_id uuid, p_name text, p_timezone text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_name text := trim(coalesce(p_name, ''));
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, null, 'manage_facilities');
  if char_length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]]' then raise exception 'Give the facility a name of up to 120 characters'; end if;
  if p_timezone is null or p_timezone not in (select name from pg_timezone_names) then raise exception 'Unknown time zone'; end if;
  update public.facilities set name = v_name, timezone = p_timezone where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'facility_updated', v_fac.id, left(v_name, 120) || ', ' || p_timezone);
end;
$$;

-- Lets an existing person work at another facility of the same organisation. The manager needs staff-management rights at
-- BOTH facilities. The person keeps one Employee ID and one PIN; the new facility gets its own staff row.
create function public.assign_staff_to_facility(p_staff_id uuid, p_facility_id uuid) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_src public.staff;
  v_dst public.facilities;
  v_id uuid;
begin
  select * into v_src from public.staff where id = p_staff_id;
  perform public._require_permission(v_src.org_id, v_src.facility_id, 'manage_staff');
  select * into v_dst from public.facilities where id = p_facility_id;
  if v_dst.id is null or v_dst.org_id is distinct from v_src.org_id then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_dst.org_id, v_dst.id, 'manage_staff');
  if not v_src.active then raise exception 'Reactivate this person before assigning them to another facility'; end if;
  if exists (select 1 from public.staff where person_id = v_src.person_id and facility_id = v_dst.id) then
    raise exception 'That person already works at this facility';
  end if;
  insert into public.staff (org_id, facility_id, display_name, person_id) values (v_src.org_id, v_dst.id, v_src.display_name, v_src.person_id) returning id into v_id;
  perform public._audit(v_dst.org_id, v_dst.id, 'staff_assigned', v_id, left(v_src.display_name, 80));
  return v_id;
end;
$$;
revoke all on function public.create_facility(uuid, text, text), public.update_facility(uuid, text, text), public.assign_staff_to_facility(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.create_facility(uuid, text, text), public.update_facility(uuid, text, text), public.assign_staff_to_facility(uuid, uuid) to authenticated;
