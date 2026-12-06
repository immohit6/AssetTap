-- AssetTap: critical access, payment and account-security fixes (additive, forward-only).
--
-- 1. Platform ownership is separated from customer ownership. Setting up a client no longer makes the AssetTap operator a member
--    (and so an "owner") of the customer's organisation; the customer's own administrator becomes its owner. Platform staff now have
--    their own roles (platform owner, service administrator), and sensitive platform actions need a fresh authenticator code.
-- 2. A facility-scoped "regional_manager" role: sees only the facilities they are granted, reads reports, and may manage the
--    facility managers and viewers of those facilities. Never platform access.
-- 3. No free trials and no unpaid access. A new organisation waits for its first payment ('incomplete'). Until the payment provider
--    confirms it, every manager read and write is refused in the database except looking at and completing billing.
--    Approved pilots and complimentary plans set by the platform owner keep working. Staff collect/return paths are not touched.
-- 4. Account security: optional authenticator for customer managers (the database still refuses anyone who HAS one but did not use
--    it), recovery requests reviewed by an authorised AssetTap service administrator, forced re-enrolment after a reset,
--    throttling helpers and an e-mail status lookup for the server (service role only).

-- ============================================================ shared helpers

-- The authenticator was used within the last p_minutes on THIS session (Supabase puts the methods and times in the token's "amr").
create function public._recent_mfa(p_minutes integer) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
     and exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array' then (select auth.jwt()) -> 'amr' else '[]'::jsonb end) a
        where a ->> 'method' in ('totp', 'mfa/totp')
          and (a ->> 'timestamp') ~ '^\d{1,12}$'
          and to_timestamp((a ->> 'timestamp')::bigint) > now() - make_interval(mins => p_minutes));
$$;

-- ============================================================ account security state (per person)

create table public.account_security (
  user_id uuid primary key references auth.users (id) on delete cascade,
  mfa_reenrol_required boolean not null default false,   -- set by an authenticator reset; cleared only by enrolling again
  mfa_prompt_snoozed_until timestamptz,                   -- "Set up later": no reminders until then
  updated_at timestamptz not null default now()
);
alter table public.account_security enable row level security;
revoke all on public.account_security from public, anon, authenticated, service_role;

-- Someone who HAS a verified authenticator must use it (unchanged). New: someone whose authenticator was reset must enrol again
-- before any manager data or function is available.
create or replace function public._mfa_ok() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified')
      then coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
    else not coalesce((select s.mfa_reenrol_required from public.account_security s where s.user_id = (select auth.uid())), false)
  end
$$;

-- ============================================================ payment: no trials, no unpaid access

alter table public.org_billing drop constraint org_billing_status_check;
alter table public.org_billing add constraint org_billing_status_check
  check (status in ('none', 'incomplete', 'trialing', 'active', 'past_due', 'cancelled', 'suspended'));
alter table public.org_billing
  add column activated_at timestamptz,        -- first time the provider confirmed a paid subscription (decides the one-time setup fee)
  add column setup_fee_paid_at timestamptz;
update public.org_billing set activated_at = coalesce(activated_at, updated_at) where status in ('active', 'past_due', 'cancelled') and plan_key <> 'pilot';
-- Safety net (same rule as 20261228): any organisation that exists now with no billing row is an existing customer from before
-- billing, so it becomes an explicit approved pilot rather than being locked out by the payment rule below.
insert into public.org_billing (org_id, plan_key, status, pilot_approved_at)
  select o.id, 'pilot', 'active', now() from public.organizations o where not exists (select 1 from public.org_billing b where b.org_id = o.id);

alter table public.billing_events drop constraint billing_events_outcome_check;
alter table public.billing_events add constraint billing_events_outcome_check
  check (outcome in ('applied', 'ignored_old', 'ignored_unknown_org', 'ignored_other_subscription', 'duplicate_subscription', 'recorded'));

alter table public.billing_checkouts add column includes_setup_fee boolean not null default false;

-- An organisation may be used only once paid (or approved by the platform owner). Never-paid, trial and "no billing" states are not.
-- Cancelled and past-due customers keep read access and returns (they were customers); growth stays blocked as before.
create function public._org_operational(p_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.org_billing b where b.org_id = p_org and b.status in ('active', 'past_due', 'cancelled', 'suspended'))
$$;

-- Permissions an unpaid organisation's owner still needs: look at billing and complete payment. Nothing else.
create function public._unpaid_allowed(p_permission text) returns boolean
language sql immutable set search_path = public, pg_temp
as $$ select p_permission = 'manage_billing' $$;

-- ============================================================ roles: regional manager

alter table public.memberships drop constraint memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role in ('owner', 'org_admin', 'regional_manager', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator'));
alter table public.role_permissions drop constraint if exists role_permissions_role_check;
alter table public.role_permissions add constraint role_permissions_role_check
  check (role in ('owner', 'org_admin', 'regional_manager', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator'));
insert into public.role_permissions (role, permission) values
  ('regional_manager', 'view'), ('regional_manager', 'view_audit'), ('regional_manager', 'manage_facility_team');
insert into public.role_permissions (role, permission) values ('owner', 'manage_facility_team'), ('org_admin', 'manage_facility_team')
  on conflict do nothing;

-- Organisation-wide roles: owner and org_admin. Everyone else, including regional managers, sees only facilities granted to them.
create or replace function public.my_orgs() returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.org_id from public.memberships m
   where m.user_id = (select auth.uid()) and public._mfa_ok() and public._org_operational(m.org_id);
$$;

create or replace function public.orgs_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.org_id from public.memberships m
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where m.user_id = (select auth.uid()) and m.role in ('owner', 'org_admin') and public._mfa_ok()
     and (public._unpaid_allowed(p_permission) or public._org_operational(m.org_id));
$$;

create or replace function public.facilities_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.facility_id from public.facility_grants g
    join public.memberships m on m.user_id = g.user_id and m.org_id = g.org_id
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where g.user_id = (select auth.uid())
     and m.role in ('regional_manager', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator')
     and public._mfa_ok() and public._org_operational(m.org_id);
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
  if not public._unpaid_allowed(p_permission) and not public._org_operational(p_org) then
    raise exception 'Your AssetTap subscription is not active. Please complete your payment to access your account.'
      using errcode = '42501', hint = 'payment_required';
  end if;
  if v_role in ('owner', 'org_admin') then return; end if;
  if p_facility is null or not exists (
    select 1 from public.facility_grants g where g.user_id = v_user and g.org_id = p_org and g.facility_id = p_facility) then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
end;
$$;

create or replace function public._require_member(p_org uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if p_org is null or not public.is_org_member(p_org) or not public._mfa_ok() or not public._org_operational(p_org) then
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
     and (public._unpaid_allowed(rp.permission) or public._org_operational(m.org_id))
     and (m.role in ('owner', 'org_admin') or exists (
           select 1 from public.facility_grants g
            where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility));
$$;

-- Role changes: regional managers are a normal organisation role chosen by the owner or an administrator.
create or replace function public.set_member_role(p_org uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_caller uuid := (select auth.uid());
  v_caller_role text;
  v_old text;
begin
  perform public._require_permission(p_org, null, 'manage_members');
  if p_role is null or p_role not in ('owner', 'org_admin', 'regional_manager', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator') then raise exception 'Unknown role'; end if;
  if p_user = v_caller then raise exception 'You can''t change your own role'; end if;
  select role into v_caller_role from public.memberships where user_id = v_caller and org_id = p_org;
  select role into v_old from public.memberships where user_id = p_user and org_id = p_org for update;
  if v_old is null then raise exception 'That person is not a member of this organisation'; end if;
  if (p_role in ('owner', 'org_admin') or v_old in ('owner', 'org_admin')) and v_caller_role <> 'owner' then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  update public.memberships set role = p_role where user_id = p_user and org_id = p_org;
  -- An organisation-wide role needs no facility grants; a narrower role starts with none of the old ones it should not keep.
  if p_role in ('owner', 'org_admin') then delete from public.facility_grants where user_id = p_user and org_id = p_org; end if;
  perform public._audit(p_org, null, 'member_role_changed', p_user, v_old || ' to ' || p_role);
end;
$$;

-- Facility access. Owners/administrators can grant anything; a regional manager may only add or remove facility managers and viewers,
-- and only for facilities they themselves are granted.
create or replace function public.set_facility_grant(p_org uuid, p_user uuid, p_facility uuid, p_granted boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_caller uuid := (select auth.uid());
  v_role text;
  v_fac public.facilities;
  v_full boolean;
begin
  select * into v_fac from public.facilities where id = p_facility and org_id = p_org;
  if v_fac.id is null then raise exception 'Unknown facility'; end if;
  begin
    perform public._require_permission(p_org, null, 'manage_members');
    v_full := true;
  exception when insufficient_privilege then
    perform public._require_permission(p_org, p_facility, 'manage_facility_team');
    v_full := false;
  end;
  select role into v_role from public.memberships where user_id = p_user and org_id = p_org;
  if v_role is null then raise exception 'That person is not a member of this organisation'; end if;
  if v_role in ('owner', 'org_admin') then raise exception 'That person already has access to every facility'; end if;
  if not v_full and (v_role not in ('facility_manager', 'viewer') or p_user = v_caller) then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_granted then
    insert into public.facility_grants (user_id, org_id, facility_id) values (p_user, p_org, p_facility) on conflict do nothing;
  else
    delete from public.facility_grants where user_id = p_user and facility_id = p_facility;
  end if;
  perform public._audit(p_org, p_facility, 'facility_grant_changed', p_user, case when p_granted then 'granted' else 'removed' end);
end;
$$;

-- The team of one facility, for its regional manager (and owners/administrators). Names and e-mails of that facility only.
create function public.list_facility_team(p_org uuid, p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, p_facility, 'manage_facility_team');
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'role', m.role) order by u.email)
      from public.facility_grants g
      join public.memberships m on m.user_id = g.user_id and m.org_id = g.org_id
      join auth.users u on u.id = m.user_id
     where g.org_id = p_org and g.facility_id = p_facility and m.role in ('facility_manager', 'viewer')), '[]'::jsonb);
end;
$$;

-- ============================================================ platform staff: roles, fresh-code rule, no customer membership

alter table public.platform_admins add column role text not null default 'owner' check (role in ('owner', 'service_admin'));
alter table public.platform_admins add column added_by uuid;

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused'));

-- Platform staff: listed in platform_admins, verified authenticator, AND this session signed in with its code.
create function public.is_platform_staff() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.platform_admins p where p.user_id = (select auth.uid()))
     and exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified')
     and coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2';
$$;

-- Unchanged meaning for every existing platform function: only the platform OWNER role passes.
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.is_platform_staff() and exists (select 1 from public.platform_admins p where p.user_id = (select auth.uid()) and p.role = 'owner');
$$;

create function public._platform_can(p_permission text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.is_platform_staff() and exists (
    select 1 from public.platform_admins p where p.user_id = (select auth.uid())
       and (p.role = 'owner' or (p.role = 'service_admin' and p_permission in ('view_customers', 'mfa_recovery'))));
$$;

-- What the operator pages need to decide what to show (the database still checks every action).
create function public.platform_me() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'listed', exists (select 1 from public.platform_admins p where p.user_id = (select auth.uid())),
    'staff', public.is_platform_staff(),
    'role', (select p.role from public.platform_admins p where p.user_id = (select auth.uid())),
    'has_factor', exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified'),
    'recent_code', public._recent_mfa(10));
$$;

-- Logged when someone who is not platform staff tries the operator sign-in (no detail beyond the account id).
create function public.platform_note_refused_signin() returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.platform_audit_log (actor_user_id, action, detail)
  select (select auth.uid()), 'platform_signin_refused', null where (select auth.uid()) is not null;
$$;

-- Add or change platform staff. Platform owner only, with a fresh authenticator code. The new person is not effective until they
-- have their own verified authenticator (is_platform_staff requires it).
create function public.platform_set_admin(p_email text, p_role text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid());
  v_target uuid;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if p_role not in ('owner', 'service_admin') then raise exception 'Choose owner or service administrator'; end if;
  if char_length(v_reason) not between 5 and 200 then raise exception 'Give a reason of 5 to 200 characters'; end if;
  select id into v_target from auth.users where lower(email) = lower(trim(coalesce(p_email, '')));
  if v_target is null then raise exception 'No account has that e-mail'; end if;
  if v_target = v_op then raise exception 'You can''t change your own platform role'; end if;
  if exists (select 1 from public.memberships where user_id = v_target) then raise exception 'That account belongs to a customer organisation. Platform staff need a separate account'; end if;
  insert into public.platform_admins (user_id, role, added_by) values (v_target, p_role, v_op)
    on conflict (user_id) do update set role = excluded.role, added_by = excluded.added_by;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'platform_admin_added', left(v_target::text || ' ' || p_role || ': ' || v_reason, 200));
end;
$$;

create function public.platform_remove_admin(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 200 then raise exception 'Give a reason of 5 to 200 characters'; end if;
  if p_user = v_op then raise exception 'You can''t remove yourself'; end if;
  if (select role from public.platform_admins where user_id = p_user) = 'owner'
     and (select count(*) from public.platform_admins where role = 'owner') <= 1 then raise exception 'Keep at least one platform owner'; end if;
  delete from public.platform_admins where user_id = p_user;
  if not found then raise exception 'That person is not platform staff'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'platform_admin_removed', left(p_user::text || ': ' || v_reason, 200));
end;
$$;

create function public.platform_list_admins() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'email', u.email, 'role', p.role, 'created_at', p.created_at,
      'has_factor', exists (select 1 from auth.mfa_factors f where f.user_id = p.user_id and f.status = 'verified')) order by p.created_at)
    from public.platform_admins p join auth.users u on u.id = p.user_id), '[]'::jsonb);
end;
$$;

-- Customer contact list for follow-up calls: who signed up, how to reach them, and where they are in sign-up and payment.
-- Platform staff with the customer permission only; every look is logged. Contact details are what the customer typed at sign-up.
create function public.platform_customer_contacts() returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not public._platform_can('view_customers') then raise exception 'Not authorised' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(r order by r ->> 'signed_up_at' desc), '[]'::jsonb) into v from (
    select jsonb_build_object(
      'user_id', u.id, 'email', u.email,
      'full_name', left(coalesce(u.raw_user_meta_data ->> 'full_name', ''), 120),
      'phone', left(coalesce(u.raw_user_meta_data ->> 'phone', ''), 40),
      'organisation_hint', left(coalesce(u.raw_user_meta_data ->> 'organisation', ''), 120),
      'email_confirmed', u.email_confirmed_at is not null,
      'signed_up_at', u.created_at,
      'org_name', o.name, 'role', m.role,
      'billing_status', coalesce(b.status, case when o.id is null then 'no_organisation' else 'none' end),
      'plan_key', b.plan_key) as r
    from auth.users u
    left join public.memberships m on m.user_id = u.id
    left join public.organizations o on o.id = m.org_id
    left join public.org_billing b on b.org_id = o.id
    where not exists (select 1 from public.platform_admins p where p.user_id = u.id)
    order by u.created_at desc limit 1000) q;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'customers_viewed', null);
  return v;
end;
$$;

-- Setting up a client: the client's administrator OWNS their organisation; the operator does NOT become a member.
-- No trial: the organisation waits for payment unless the platform owner approves a pilot or complimentary plan.
create or replace function public.platform_create_client(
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
  perform pg_advisory_xact_lock(hashtextextended('assettap:org:' || v_admin::text, 0));
  if exists (select 1 from public.memberships where user_id = v_admin) then raise exception 'That person already belongs to an organisation'; end if;
  if exists (select 1 from public.platform_admins where user_id = v_admin) then raise exception 'Choose the client''s administrator, not a platform operator'; end if;

  insert into public.organizations (name) values (v_org_name) returning id into v_org;
  insert into public.memberships (user_id, org_id, role) values (v_admin, v_org, 'owner');
  insert into public.facilities (org_id, name, timezone) values (v_org, v_fac_name, p_timezone) returning id into v_fac;
  perform public._provision_commercial_org(v_org, 'starter', 'monthly');
  insert into public.audit_log (org_id, facility_id, actor_user_id, actor_email, action, subject_id, detail)
    values (v_org, null, v_op, 'AssetTap support', 'client_created', v_org, 'Set up by the AssetTap team; the administrator was chosen at set-up');
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'client_created', v_org::text);
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;

-- Review list of operator accounts that still hold a customer membership from the old set-up behaviour. Nothing is removed
-- automatically: the platform owner reviews and fixes each one (see docs/SECURITY_REVIEW.md).
create function public.platform_operator_memberships() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'org_id', m.org_id, 'org_name', o.name, 'role', m.role))
    from public.memberships m join public.platform_admins p on p.user_id = m.user_id
    join auth.users u on u.id = m.user_id join public.organizations o on o.id = m.org_id), '[]'::jsonb);
end;
$$;

-- ============================================================ payment provisioning and provider events

-- New organisations wait for payment. No trial row, ever. The plan is only the customer's choice until the provider confirms.
create or replace function public._provision_commercial_org(p_org uuid, p_plan text, p_interval text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare p public.plans;
begin
  select * into p from public.plans where key = p_plan and is_public;
  if p.key is null then raise exception 'Unknown plan'; end if;
  if p_interval is null or p_interval not in ('monthly', 'annual') then raise exception 'Unknown billing interval'; end if;
  insert into public.org_billing (org_id, plan_key, status, interval) values (p_org, p.key, 'incomplete', p_interval)
    on conflict (org_id) do nothing;
  if not found then return; end if;
  insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
    select f.id, f.org_id, p.key, p_interval, 'subscription' from public.facilities f where f.org_id = p_org on conflict (facility_id) do nothing;
  insert into public.billing_events (provider_event_id, org_id, type, outcome) values ('local:signup:' || p_org::text, p_org, 'awaiting_payment', 'applied');
end;
$$;

-- A customer who picked a different plan before paying may change it (never after: then the provider's Portal is used).
create function public.set_pending_plan(p_org uuid, p_plan text, p_interval text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
  if p_interval not in ('monthly', 'annual') then raise exception 'Unknown billing interval'; end if;
  update public.org_billing set plan_key = p_plan, interval = p_interval, updated_at = now() where org_id = p_org and status in ('incomplete', 'none');
  if not found then raise exception 'The plan can only be changed here before the first payment'; end if;
  update public.facility_entitlements set plan_key = p_plan, interval = p_interval, updated_at = now() where org_id = p_org and source <> 'operator';
end;
$$;

-- Provider events. New: 'incomplete' (first payment not made) keeps the organisation locked; an event for a DIFFERENT subscription
-- can never downgrade a paid one (a second, abandoned checkout); a second paid subscription is recorded for the operator instead of
-- overwriting; the first confirmed payment stamps activated_at, which also marks the one-time setup fee as paid when it was charged.
create or replace function public.apply_billing_event(
  p_event_id text, p_type text, p_org uuid, p_plan text, p_status text, p_interval text,
  p_customer text, p_subscription text, p_period_end timestamptz, p_event_created timestamptz
) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  v_outcome text;
  v_since timestamptz;
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then raise exception 'Bad event id'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id, 0));
  if exists (select 1 from public.billing_events where provider_event_id = p_event_id) then return 'duplicate'; end if;
  if p_status not in ('none', 'incomplete', 'trialing', 'active', 'past_due', 'cancelled', 'suspended') then raise exception 'Bad status'; end if;
  if not exists (select 1 from public.plans where key = p_plan) then raise exception 'Unknown plan'; end if;
  if p_org is null or not exists (select 1 from public.organizations where id = p_org) then
    insert into public.billing_events (provider_event_id, org_id, type, outcome) values (p_event_id, null, left(p_type, 100), 'ignored_unknown_org');
    return 'ignored_unknown_org';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:billing:' || p_org::text, 0));
  select * into b from public.org_billing where org_id = p_org for update;
  if b.org_id is not null and b.stripe_subscription_id is not null and p_subscription is not null and p_subscription <> b.stripe_subscription_id
     and b.status in ('active', 'past_due') then
    v_outcome := case when p_status in ('active', 'past_due') then 'duplicate_subscription' else 'ignored_other_subscription' end;
  elsif b.org_id is not null and b.last_event_at is not null and p_event_created < b.last_event_at then
    v_outcome := 'ignored_old';
  else
    v_since := case when p_status = 'past_due' then coalesce(case when b.status = 'past_due' then b.past_due_since end, p_event_created) end;
    insert into public.org_billing (org_id, plan_key, status, interval, stripe_customer_id, stripe_subscription_id, current_period_end, past_due_since, last_event_at, updated_at, activated_at)
      values (p_org, p_plan, p_status, p_interval, p_customer, p_subscription, p_period_end, v_since, p_event_created, now(),
              case when p_status = 'active' then now() end)
      on conflict (org_id) do update set plan_key = excluded.plan_key, status = excluded.status, interval = excluded.interval,
        stripe_customer_id = coalesce(excluded.stripe_customer_id, public.org_billing.stripe_customer_id),
        stripe_subscription_id = coalesce(excluded.stripe_subscription_id, public.org_billing.stripe_subscription_id),
        current_period_end = excluded.current_period_end, past_due_since = excluded.past_due_since,
        trial_ends_at = null,
        pilot_approved_at = null,
        suspended_at = case when excluded.status = 'suspended' then coalesce(public.org_billing.suspended_at, now()) else public.org_billing.suspended_at end,
        activated_at = case when excluded.status = 'active' then coalesce(public.org_billing.activated_at, now()) else public.org_billing.activated_at end,
        setup_fee_paid_at = case when excluded.status = 'active' and public.org_billing.setup_fee_paid_at is null
                                  and exists (select 1 from public.billing_checkouts c where c.org_id = p_org and c.includes_setup_fee)
                                 then now() else public.org_billing.setup_fee_paid_at end,
        last_event_at = excluded.last_event_at, updated_at = now();
    if p_plan <> 'pilot' then
      insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
        select f.id, f.org_id, p_plan, p_interval, 'subscription'
        from public.facilities f where f.org_id = p_org and f.archived_at is null
        on conflict (facility_id) do update set plan_key = excluded.plan_key, interval = excluded.interval, source = excluded.source,
          effective_from = now(), updated_at = now()
        where public.facility_entitlements.source <> 'operator';
    end if;
    v_outcome := 'applied';
  end if;
  insert into public.billing_events (provider_event_id, org_id, type, outcome) values (p_event_id, p_org, left(p_type, 100), v_outcome);
  return v_outcome;
end;
$$;

-- Payment notices that change nothing by themselves (failed invoice, refund, dispute, completed checkout): kept for the operator.
create function public.record_billing_notice(p_event_id text, p_type text, p_org uuid) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then raise exception 'Bad event id'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id, 0));
  if exists (select 1 from public.billing_events where provider_event_id = p_event_id) then return 'duplicate'; end if;
  insert into public.billing_events (provider_event_id, org_id, type, outcome)
    values (p_event_id, case when exists (select 1 from public.organizations where id = p_org) then p_org end, left(p_type, 100), 'recorded');
  return 'recorded';
end;
$$;

-- Checkout attempts now say whether they carried the one-time setup fee.
drop function public.record_billing_checkout(uuid, text, text, text, uuid);
create function public.record_billing_checkout(p_org uuid, p_session text, p_plan text, p_interval text, p_user uuid, p_setup_fee boolean default false) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
  insert into public.billing_checkouts (org_id, provider_session_id, plan_key, interval, created_by, includes_setup_fee)
    values (p_org, p_session, p_plan, p_interval, p_user, coalesce(p_setup_fee, false))
    on conflict (provider_session_id) do nothing;
end;
$$;

-- Earlier checkout sessions for an organisation (so the server can expire them before opening a new one). Service role only.
create function public.open_checkout_sessions(p_org uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(array_agg(provider_session_id order by created_at desc), '{}') from public.billing_checkouts
       where org_id = p_org and created_at > now() - interval '24 hours' $$;

-- Free trials are no longer offered: the operator control keeps "pilot" and "complimentary" only.
create or replace function public.platform_set_org_billing(p_org uuid, p_mode text, p_plan text, p_days integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown organisation'; end if;
  if char_length(v_reason) not between 5 and 200 then raise exception 'Give a reason of 5 to 200 characters'; end if;
  if p_mode = 'pilot' then
    insert into public.org_billing (org_id, plan_key, status, pilot_approved_at, activated_at) values (p_org, 'pilot', 'active', now(), now())
      on conflict (org_id) do update set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, past_due_since = null,
        pilot_approved_at = now(), activated_at = coalesce(public.org_billing.activated_at, now()), updated_at = now();
    delete from public.facility_entitlements where org_id = p_org;
  elsif p_mode = 'complimentary' then
    if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
    insert into public.org_billing (org_id, plan_key, status, activated_at) values (p_org, p_plan, 'active', now())
      on conflict (org_id) do update set plan_key = p_plan, status = 'active', trial_ends_at = null, past_due_since = null, pilot_approved_at = null,
        activated_at = coalesce(public.org_billing.activated_at, now()), updated_at = now();
    insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
      select f.id, f.org_id, p_plan, null, 'operator' from public.facilities f where f.org_id = p_org and f.archived_at is null
      on conflict (facility_id) do update set plan_key = excluded.plan_key, source = excluded.source, effective_from = now(), updated_at = now();
  elsif p_mode = 'trial' then
    raise exception 'Free trials are no longer offered';
  else
    raise exception 'Choose pilot or complimentary';
  end if;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values ((select auth.uid()), 'org_billing_set', left(p_org::text || ' ' || p_mode || ' ' || coalesce(p_plan, '') || ': ' || v_reason, 200));
end;
$$;

-- What the billing screen and the website's status call read. New state 'payment_required' for a never-paid organisation.
create or replace function public.get_activation_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  p public.plans;
  v_state text;
  v_pending public.billing_checkouts;
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  select * into b from public.org_billing where org_id = p_org;
  select * into p from public.plans where key = coalesce(b.plan_key, 'pilot');
  select * into v_pending from public.billing_checkouts c where c.org_id = p_org and c.created_at > now() - interval '2 hours' order by c.created_at desc limit 1;
  v_state := case
    when b.org_id is null then 'payment_required'
    when b.suspended_at is not null or b.status = 'suspended' then 'suspended'
    when b.status = 'cancelled' then 'cancelled'
    when b.plan_key = 'pilot' and b.status = 'active' then 'pilot'
    when b.status = 'past_due' then case when public._billing_block_reason(p_org) is null then 'past_due_grace' else 'past_due_restricted' end
    when b.status = 'active' then 'active'
    else 'payment_required' end;
  if v_pending.id is not null and v_state in ('payment_required', 'cancelled')
     and not (b.stripe_subscription_id is not null and b.last_event_at is not null and b.last_event_at >= v_pending.created_at and b.status = 'active') then
    v_state := 'processing';
  end if;
  return jsonb_build_object(
    'state', v_state, 'plan_key', p.key, 'plan_name', p.name, 'interval', b.interval, 'status', coalesce(b.status, 'none'),
    'trial_ends_at', null, 'current_period_end', b.current_period_end, 'past_due_since', b.past_due_since,
    'grace_ends_at', case when b.status = 'past_due' and b.past_due_since is not null then b.past_due_since + make_interval(days => public._billing_grace_days()) end,
    'restricted_reason', public._billing_block_reason(p_org),
    'has_payment_account', b.stripe_customer_id is not null,
    'operational', public._org_operational(p_org),
    'activated_at', b.activated_at,
    'setup_fee_due', b.activated_at is null and b.setup_fee_paid_at is null,
    'pending_checkout', case when v_pending.id is not null then jsonb_build_object('plan', v_pending.plan_key, 'interval', v_pending.interval, 'started_at', v_pending.created_at) end,
    'facilities', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'plan_key', (public._facility_plan(f.id)).key, 'plan_name', (public._facility_plan(f.id)).name,
        'asset_limit', public._facility_asset_limit(f.id),
        'active_assets', (select count(*) from public.assets a where a.facility_id = f.id and a.status <> 'retired')) order by f.name)
      from public.facilities f where f.org_id = p_org and f.archived_at is null), '[]'::jsonb));
end;
$$;

-- Where a signed-in customer stands, in one call, for routing (works before payment; reads only the caller's own rows).
create function public.my_account_state() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  m public.memberships;
  b public.org_billing;
  s public.account_security;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into s from public.account_security where user_id = v_user;
  select * into m from public.memberships where user_id = v_user order by created_at limit 1;
  if m.user_id is not null then select * into b from public.org_billing where org_id = m.org_id; end if;
  return jsonb_build_object(
    'has_org', m.user_id is not null,
    'org_id', m.org_id,
    'role', m.role,
    'can_bill', m.role = 'owner',
    'operational', case when m.user_id is null then false else public._org_operational(m.org_id) end,
    'billing_status', coalesce(b.status, 'none'),
    'platform_staff_listed', exists (select 1 from public.platform_admins p where p.user_id = v_user),
    'has_factor', exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified'),
    'reenrol_required', coalesce(s.mfa_reenrol_required, false),
    'mfa_choice_made', s.user_id is not null,
    'snoozed_until', s.mfa_prompt_snoozed_until);
end;
$$;

-- Self-service sign-up. Same as before, except: platform staff accounts can never become customers, and no trial is created.
create or replace function public.create_organization_with_facility(
  p_org_name text, p_facility_name text,
  p_timezone text default 'Australia/Melbourne', p_overdue_hours integer default 12,
  p_plan text default 'starter', p_interval text default 'monthly'
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  v_org uuid;
  v_fac uuid;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if exists (select 1 from public.platform_admins where user_id = v_user) then
    raise exception 'AssetTap staff accounts cannot create customer organisations' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:org:' || v_user::text, 0));
  if exists (select 1 from public.memberships where user_id = v_user) then
    raise exception 'You already belong to an organisation';
  end if;
  if p_timezone not in (select name from pg_timezone_names) then
    raise exception 'Unknown time zone';
  end if;
  if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
  insert into public.organizations (name) values (trim(p_org_name)) returning id into v_org;
  insert into public.memberships (user_id, org_id, role) values (v_user, v_org, 'owner');
  insert into public.facilities (org_id, name, timezone, overdue_hours)
    values (v_org, trim(p_facility_name), p_timezone, p_overdue_hours) returning id into v_fac;
  perform public._provision_commercial_org(v_org, p_plan, p_interval);
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;

-- ============================================================ authenticator: optional for customer managers, recovery by AssetTap

create function public.my_security() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid()); s public.account_security;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into s from public.account_security where user_id = v_user;
  return jsonb_build_object(
    'has_factor', exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified'),
    'reenrol_required', coalesce(s.mfa_reenrol_required, false),
    'mfa_mandatory', exists (select 1 from public.platform_admins p where p.user_id = v_user) or coalesce(s.mfa_reenrol_required, false),
    'snoozed_until', s.mfa_prompt_snoozed_until,
    'open_recovery_request', exists (select 1 from public.mfa_recovery_requests r where r.user_id = v_user and r.status = 'open'));
end;
$$;

-- "Set up later". Refused when the authenticator is mandatory for this person or already set up.
create function public.snooze_mfa_prompt(p_days integer default 14) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid()); v_until timestamptz;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if exists (select 1 from public.platform_admins p where p.user_id = v_user)
     or coalesce((select mfa_reenrol_required from public.account_security where user_id = v_user), false) then
    raise exception 'Two-step sign-in is required for this account';
  end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified') then raise exception 'Two-step sign-in is already set up'; end if;
  v_until := now() + make_interval(days => least(greatest(coalesce(p_days, 14), 1), 30));
  insert into public.account_security (user_id, mfa_prompt_snoozed_until) values (v_user, v_until)
    on conflict (user_id) do update set mfa_prompt_snoozed_until = excluded.mfa_prompt_snoozed_until, updated_at = now();
  return v_until;
end;
$$;

-- Called after the person confirms a new authenticator: clears the forced re-enrolment once a verified factor exists.
create function public.mfa_enrolment_completed() returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified') then return; end if;
  update public.account_security set mfa_reenrol_required = false, mfa_prompt_snoozed_until = null, updated_at = now() where user_id = v_user;
end;
$$;

create table public.mfa_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,   -- kept (anonymised) if the account is ever deleted
  reason text not null check (char_length(reason) between 1 and 500),
  callback_phone text check (callback_phone is null or char_length(callback_phone) <= 40),
  status text not null default 'open' check (status in ('open', 'completed', 'rejected')),
  created_at timestamptz not null default now(),
  handled_by uuid,
  handled_at timestamptz,
  verification text check (verification is null or char_length(verification) <= 300),
  outcome_note text check (outcome_note is null or char_length(outcome_note) <= 300)
);
create unique index mfa_recovery_one_open on public.mfa_recovery_requests (user_id) where status = 'open';
create index mfa_recovery_user_idx on public.mfa_recovery_requests (user_id, created_at desc);
alter table public.mfa_recovery_requests enable row level security;
revoke all on public.mfa_recovery_requests from public, anon, authenticated, service_role;

-- Requests are a permanent record: never deleted; once decided, never changed; the request itself never changes.
create function public._mfa_recovery_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then raise exception 'mfa_recovery_requests is a permanent record'; end if;
  if new.user_id is null and old.user_id is not null and new.status = old.status and new.reason = old.reason and new.created_at = old.created_at then
    return new;   -- the account was deleted: the record stays, without the link
  end if;
  if old.status <> 'open' or new.user_id is distinct from old.user_id or new.reason <> old.reason or new.created_at <> old.created_at then
    raise exception 'A decided recovery request cannot be changed';
  end if;
  return new;
end;
$$;
create trigger mfa_recovery_guard before update or delete on public.mfa_recovery_requests for each row execute function public._mfa_recovery_guard();

-- The person (signed in with their password, but without their authenticator) asks for a reset. It does nothing by itself.
create function public.request_mfa_recovery(p_reason text, p_phone text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := (select auth.uid());
  v_reason text := trim(coalesce(p_reason, ''));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified') then raise exception 'This account has no authenticator to reset'; end if;
  if char_length(v_reason) not between 5 and 500 then raise exception 'Tell us briefly what happened (5 to 500 characters)'; end if;
  if v_phone is not null and v_phone !~ '^[+0-9 ()-]{6,40}$' then raise exception 'Enter a phone number we can call you back on'; end if;
  if exists (select 1 from public.mfa_recovery_requests where user_id = v_user and status = 'open') then raise exception 'You already have a request open. AssetTap will contact you'; end if;
  if (select count(*) from public.mfa_recovery_requests where user_id = v_user and created_at > now() - interval '24 hours') >= 3 then
    raise exception 'Too many requests today. Please contact AssetTap support';
  end if;
  insert into public.mfa_recovery_requests (user_id, reason, callback_phone) values (v_user, v_reason, v_phone) returning id into v_id;
  return v_id;
end;
$$;

create function public.platform_mfa_requests() returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not public._platform_can('mfa_recovery') then raise exception 'Not authorised' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(r order by (r ->> 'status') = 'open' desc, r ->> 'created_at' desc), '[]'::jsonb) into v from (
    select jsonb_build_object(
      'id', q.id, 'user_id', q.user_id, 'email', u.email,
      'full_name', left(coalesce(u.raw_user_meta_data ->> 'full_name', ''), 120),
      'phone_on_file', left(coalesce(u.raw_user_meta_data ->> 'phone', ''), 40),
      'callback_phone', q.callback_phone, 'reason', q.reason, 'status', q.status, 'created_at', q.created_at,
      'handled_at', q.handled_at, 'verification', q.verification, 'outcome_note', q.outcome_note,
      'is_platform_staff', exists (select 1 from public.platform_admins p where p.user_id = q.user_id),
      'organisations', (select coalesce(jsonb_agg(jsonb_build_object('name', o.name, 'role', m.role)), '[]'::jsonb)
                          from public.memberships m join public.organizations o on o.id = m.org_id where m.user_id = q.user_id),
      'factors', (select count(*) from auth.mfa_factors f where f.user_id = q.user_id and f.status = 'verified')) as r
    from public.mfa_recovery_requests q join auth.users u on u.id = q.user_id
    order by q.created_at desc limit 200) x;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'mfa_requests_viewed', null);
  return v;
end;
$$;

-- An authorised administrator decides a request: reset (after recording how identity was verified) or reject.
-- Reset: removes the person's authenticators, ends every session, and requires them to enrol again before anything is available.
-- Platform staff accounts are never reset here (separate two-person procedure, docs/RUNBOOK_MFA_RECOVERY.md).
create function public.platform_resolve_mfa_request(p_request uuid, p_action text, p_verification text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid());
  q public.mfa_recovery_requests;
  v_verification text := trim(coalesce(p_verification, ''));
  v_note text := trim(coalesce(p_note, ''));
  v_factors integer := 0;
  v_sessions integer := 0;
begin
  if not public._platform_can('mfa_recovery') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  select * into q from public.mfa_recovery_requests where id = p_request for update;
  if q.id is null then raise exception 'Unknown request'; end if;
  if q.status <> 'open' then raise exception 'That request has already been decided'; end if;
  if q.user_id = v_op then raise exception 'You can''t decide your own request'; end if;
  if char_length(v_note) not between 5 and 300 then raise exception 'Record the reason for your decision (5 to 300 characters)'; end if;
  if p_action = 'reject' then
    update public.mfa_recovery_requests set status = 'rejected', handled_by = v_op, handled_at = now(), verification = nullif(v_verification, ''), outcome_note = v_note where id = q.id;
    insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'mfa_request_rejected', left(q.user_id::text || ': ' || v_note, 200));
    return jsonb_build_object('outcome', 'rejected');
  end if;
  if p_action <> 'reset' then raise exception 'Choose reset or reject'; end if;
  if exists (select 1 from public.platform_admins where user_id = q.user_id) then
    raise exception 'Platform staff authenticators are reset only through the separate platform recovery procedure';
  end if;
  if char_length(v_verification) not between 10 and 300 then raise exception 'Record how you verified this person''s identity (10 to 300 characters)'; end if;
  delete from auth.mfa_factors where user_id = q.user_id;
  get diagnostics v_factors = row_count;
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using q.user_id;
    get diagnostics v_sessions = row_count;
  end if;
  insert into public.account_security (user_id, mfa_reenrol_required) values (q.user_id, true)
    on conflict (user_id) do update set mfa_reenrol_required = true, mfa_prompt_snoozed_until = null, updated_at = now();
  update public.mfa_recovery_requests set status = 'completed', handled_by = v_op, handled_at = now(), verification = v_verification, outcome_note = v_note where id = q.id;
  insert into public.account_notices (user_id, kind, email) select q.user_id, 'mfa_reset', u.email from auth.users u where u.id = q.user_id;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values (v_op, 'mfa_reset', left(q.user_id::text || ' factors=' || v_factors || ' sessions=' || v_sessions || ': ' || v_note, 200));
  return jsonb_build_object('outcome', 'reset', 'factors_removed', v_factors, 'sessions_ended', v_sessions);
end;
$$;

-- Security e-mails to a person (not tied to a facility, so not in the facility alert outbox). The server sends them.
create table public.account_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('mfa_reset')),
  email text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'dead')),
  attempts integer not null default 0,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index account_notices_pending_idx on public.account_notices (status, created_at) where status = 'pending';
create index account_notices_user_idx on public.account_notices (user_id);
alter table public.account_notices enable row level security;
revoke all on public.account_notices from public, anon, authenticated, service_role;

create function public.claim_account_notices(p_limit integer default 20) returns setof public.account_notices
language sql security definer set search_path = public, pg_temp
as $$
  update public.account_notices n set attempts = n.attempts + 1
   where n.id in (select id from public.account_notices where status = 'pending' and attempts < 8 order by created_at limit least(greatest(p_limit, 1), 100) for update skip locked)
  returning n.*;
$$;

create function public.finish_account_notice(p_id uuid, p_sent boolean, p_error text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  update public.account_notices set
    status = case when p_sent then 'sent' when attempts >= 8 then 'dead' else 'pending' end,
    sent_at = case when p_sent then now() end, last_error = left(p_error, 300)
   where id = p_id;
$$;

-- ============================================================ sign-up protection (server only)

-- Whether an e-mail already has an account, for the sign-up page. Service role only: the browser can never ask this directly.
create function public.auth_email_status(p_email text) returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when u.id is null then 'none'
    when u.email_confirmed_at is null then 'unconfirmed'
    else 'confirmed' end
  from (select 1) one left join auth.users u on lower(u.email) = lower(trim(coalesce(p_email, '')));
$$;

-- Fixed-window counters for sign-up, sign-in and reset attempts. Keys are hashes made by the server (never raw e-mails or addresses).
create table public.request_throttle (
  key text not null check (char_length(key) between 8 and 100),
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (key, window_start)
);
alter table public.request_throttle enable row level security;
revoke all on public.request_throttle from public, anon, authenticated, service_role;

-- Counts one attempt and says whether it is still within the limit.
create function public.throttle_hit(p_key text, p_window_seconds integer, p_max integer) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_start timestamptz; v_hits integer;
begin
  if p_window_seconds not between 10 and 86400 or p_max not between 1 and 10000 then raise exception 'Bad limit'; end if;
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.request_throttle (key, window_start, hits) values (p_key, v_start, 1)
    on conflict (key, window_start) do update set hits = public.request_throttle.hits + 1
    returning hits into v_hits;
  if random() < 0.02 then delete from public.request_throttle where window_start < now() - interval '2 days'; end if;
  return v_hits <= p_max;
end;
$$;

-- ============================================================ privileges

revoke all on function public._recent_mfa(integer), public._org_operational(uuid), public._unpaid_allowed(text), public._mfa_recovery_guard(),
  public.list_facility_team(uuid, uuid), public.is_platform_staff(), public._platform_can(text), public.platform_me(), public.platform_note_refused_signin(),
  public.platform_set_admin(text, text, text), public.platform_remove_admin(uuid, text), public.platform_list_admins(), public.platform_customer_contacts(),
  public.platform_operator_memberships(), public.set_pending_plan(uuid, text, text), public.record_billing_notice(text, text, uuid),
  public.record_billing_checkout(uuid, text, text, text, uuid, boolean), public.open_checkout_sessions(uuid), public.my_account_state(),
  public.my_security(), public.snooze_mfa_prompt(integer), public.mfa_enrolment_completed(), public.request_mfa_recovery(text, text),
  public.platform_mfa_requests(), public.platform_resolve_mfa_request(uuid, text, text, text), public.claim_account_notices(integer),
  public.finish_account_notice(uuid, boolean, text), public.auth_email_status(text), public.throttle_hit(text, integer, integer)
  from public, anon, authenticated, service_role;

grant execute on function public.list_facility_team(uuid, uuid), public.is_platform_staff(), public.platform_me(), public.platform_note_refused_signin(),
  public.platform_set_admin(text, text, text), public.platform_remove_admin(uuid, text), public.platform_list_admins(), public.platform_customer_contacts(),
  public.platform_operator_memberships(), public.set_pending_plan(uuid, text, text), public.my_account_state(), public.my_security(),
  public.snooze_mfa_prompt(integer), public.mfa_enrolment_completed(), public.request_mfa_recovery(text, text), public.platform_mfa_requests(),
  public.platform_resolve_mfa_request(uuid, text, text, text) to authenticated;
grant execute on function public.record_billing_notice(text, text, uuid), public.record_billing_checkout(uuid, text, text, text, uuid, boolean),
  public.open_checkout_sessions(uuid), public.claim_account_notices(integer), public.finish_account_notice(uuid, boolean, text),
  public.auth_email_status(text), public.throttle_hit(text, integer, integer) to service_role;
