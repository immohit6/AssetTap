-- Pay first, organisation details after (owner request, 13 Dec 2026). A new customer picks a plan, confirms their email, and goes straight to
-- payment. The organisation is created at once with a temporary name; once the payment is confirmed they complete one short page
-- (organisation name, first facility name, time zone) before the dashboard opens. Additive and forward-only.
--
-- Every organisation that exists today counts as done (default true), so nobody already using AssetTap is affected.

alter table public.organizations add column details_confirmed boolean not null default true;

-- 1. Start: create the organisation straight away with placeholder names. Same checks as the old form (platform staff and people who
--    already belong to an organisation are refused, plan and interval are validated) because it calls the same function.
create function public.create_pending_organisation(p_plan text default 'starter', p_interval text default 'monthly') returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_res jsonb; v_org uuid;
begin
  if (select auth.uid()) is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  v_res := public.create_organization_with_facility('New organisation (awaiting payment)', 'Main facility', 'Australia/Melbourne', 12, p_plan, p_interval);
  v_org := (v_res ->> 'org_id')::uuid;
  update public.organizations set details_confirmed = false where id = v_org;
  return v_res;
end;
$$;

-- 2. Finish: the owner of a still-pending organisation gives the real names. One time only, and only for their own organisation.
create function public.complete_organisation_details(p_org_name text, p_facility_name text, p_timezone text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_fac uuid;
  v_o text := btrim(coalesce(p_org_name, ''));
  v_f text := btrim(coalesce(p_facility_name, ''));
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  select m.org_id into v_org from public.memberships m join public.organizations o on o.id = m.org_id
   where m.user_id = v_user and m.role = 'owner' and not o.details_confirmed order by m.created_at limit 1;
  if v_org is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if char_length(v_o) not between 1 and 120 or v_o ~ '[[:cntrl:]]' then raise exception 'Give your organisation a name of up to 120 characters'; end if;
  if char_length(v_f) not between 1 and 120 or v_f ~ '[[:cntrl:]]' then raise exception 'Give the facility a name of up to 120 characters'; end if;
  if p_timezone is null or p_timezone not in (select name from pg_timezone_names) then raise exception 'Unknown time zone'; end if;
  select id into v_fac from public.facilities where org_id = v_org and archived_at is null order by created_at limit 1;
  if v_fac is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  update public.organizations set name = v_o, details_confirmed = true where id = v_org;
  update public.facilities set name = v_f, timezone = p_timezone where id = v_fac;
  perform public._audit(v_org, v_fac, 'organisation_details_confirmed', v_org, left(v_o, 120) || ' / ' || left(v_f, 120) || ', ' || p_timezone);
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;

-- 3. The account state now says whether the details are still to come.
create or replace function public.my_account_state() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  m public.memberships;
  b public.org_billing;
  s public.account_security;
  v_pending boolean := false;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into s from public.account_security where user_id = v_user;
  select * into m from public.memberships where user_id = v_user order by created_at limit 1;
  if m.user_id is not null then
    select * into b from public.org_billing where org_id = m.org_id;
    select not o.details_confirmed into v_pending from public.organizations o where o.id = m.org_id;
  end if;
  return jsonb_build_object(
    'has_org', m.user_id is not null,
    'org_id', m.org_id,
    'role', m.role,
    'can_bill', m.role = 'owner',
    'operational', case when m.user_id is null then false else public._org_operational(m.org_id) end,
    'billing_status', coalesce(b.status, 'none'),
    'details_pending', coalesce(v_pending, false),
    'platform_staff_listed', exists (select 1 from public.platform_admins p where p.user_id = v_user),
    'has_factor', exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified'),
    'reenrol_required', coalesce(s.mfa_reenrol_required, false),
    'mfa_choice_made', s.user_id is not null,
    'snoozed_until', s.mfa_prompt_snoozed_until);
end;
$$;

-- 4. One more administrative action in the audit history (the full existing list, plus 'organisation_details_confirmed').
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated', 'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked',
  'pin_lockout_cleared', 'staff_bulk_imported', 'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked',
  'staff_anonymised', 'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed', 'maintenance_plan_created',
  'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned', 'auto_missing_changed', 'note_redacted', 'asset_moved',
  'facility_archived', 'job_created', 'job_assigned', 'job_cancelled', 'client_created', 'badge_registered', 'badge_removed',
  'badge_signin_changed', 'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted',
  'guest_equipment_changed', 'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed',
  'dock_created', 'allocation_changed', 'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed',
  'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved', 'dock_controller_registered', 'dock_controller_revoked',
  'telemetry_settings_changed', 'emergency_custody', 'due_extended', 'handover_settings_changed', 'handover_confirmed', 'handover_escalated',
  'plan_change_requested', 'plan_changed', 'assets_plan_selection', 'asset_plan_return', 'staff_designations_imported', 'asset_hold_placed',
  'asset_hold_released', 'staff_passkeys_revoked', 'upgrade_requested', 'alert_route_changed', 'organisation_details_confirmed'));

revoke all on function public.create_pending_organisation(text, text), public.complete_organisation_details(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_pending_organisation(text, text), public.complete_organisation_details(text, text, text) to authenticated;
