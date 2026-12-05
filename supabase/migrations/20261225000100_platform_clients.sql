-- The platform operator sets up a client: creates the organisation and its first facility, stays the organisation's owner
-- (billing, and the only person who can create administrators), and makes the client's chosen person its administrator.
-- The administrator must already have an account (they sign up first); no e-mail invitation is needed. Operator-only, audited
-- in the operator log and, inside the new organisation, in the admin log (so the client can see who set it up).

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created'));

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived',
  'job_created', 'job_assigned', 'job_cancelled', 'client_created'));

create function public.platform_create_client(
  p_org_name text, p_facility_name text, p_timezone text, p_admin_email text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid());
  v_org_name text := trim(coalesce(p_org_name, ''));
  v_fac_name text := trim(coalesce(p_facility_name, ''));
  v_email text := lower(trim(coalesce(p_admin_email, '')));
  v_admin uuid;
  v_org uuid;
  v_fac uuid;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if char_length(v_org_name) not between 1 and 120 or v_org_name ~ '[[:cntrl:]]' then raise exception 'Give the client a name of up to 120 characters'; end if;
  if char_length(v_fac_name) not between 1 and 120 or v_fac_name ~ '[[:cntrl:]]' then raise exception 'Give the first facility a name of up to 120 characters'; end if;
  if p_timezone is null or p_timezone not in (select name from pg_timezone_names) then raise exception 'Unknown time zone'; end if;
  if v_email = '' or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+$' then raise exception 'Enter the administrator''s e-mail address'; end if;
  select id into v_admin from auth.users where lower(email) = v_email;
  if v_admin is null then raise exception 'No account has that e-mail yet. Ask them to sign up first'; end if;
  if v_admin = v_op then raise exception 'Choose the client''s administrator, not yourself'; end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:org:' || v_admin::text, 0));   -- the same lock as self-service sign-up
  if exists (select 1 from public.memberships where user_id = v_admin) then raise exception 'That person already belongs to an organisation'; end if;
  if exists (select 1 from public.platform_admins where user_id = v_admin) then raise exception 'Choose the client''s administrator, not a platform operator'; end if;

  insert into public.organizations (name) values (v_org_name) returning id into v_org;
  insert into public.memberships (user_id, org_id, role) values (v_op, v_org, 'owner'), (v_admin, v_org, 'org_admin');
  insert into public.facilities (org_id, name, timezone) values (v_org, v_fac_name, p_timezone) returning id into v_fac;
  perform public._audit(v_org, null, 'client_created', v_org, 'Set up by the AssetTap team; the administrator was chosen at set-up');
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'client_created', v_org::text);
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;
revoke all on function public.platform_create_client(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.platform_create_client(text, text, text, text) to authenticated;
