-- AssetTap customer activation (additive). Replaces the unlimited "no billing row" default for NEW customers with an explicit,
-- time-limited trial; existing organisations are grandfathered as approved pilots in one reviewed statement below.
-- Rules kept: staff collect/return/transfer/fault are never blocked by billing. Security suspension is independent of billing.

alter table public.org_billing
  add column trial_started_at timestamptz,
  add column trial_ends_at timestamptz,
  add column pilot_approved_at timestamptz,
  add column suspended_at timestamptz;   -- a security or policy suspension: independent of payment, only an operator lifts it
update public.org_billing set suspended_at = now() where status = 'suspended';
alter table public.facility_entitlements
  add column source text not null default 'subscription' check (source in ('trial', 'subscription', 'operator'));

-- ---- Controlled grandfathering: every organisation that exists NOW and has no billing row becomes an explicit approved pilot.
-- (Review the list before applying: select id, name from organizations where id not in (select org_id from org_billing).)
insert into public.org_billing (org_id, plan_key, status, pilot_approved_at)
  select o.id, 'pilot', 'active', now() from public.organizations o where not exists (select 1 from public.org_billing b where b.org_id = o.id);

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended', 'org_billing_set', 'org_suspension_set'));

-- Checkout attempts, so the dashboard can say "processing" until the provider confirms. Never grants anything by itself.
create table public.billing_checkouts (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations (id),
  provider_session_id text not null unique check (char_length(provider_session_id) between 1 and 200),
  plan_key text not null references public.plans (key),
  interval text not null check (interval in ('monthly', 'annual')),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index billing_checkouts_org_idx on public.billing_checkouts (org_id, created_at desc);
create index billing_checkouts_plan_idx on public.billing_checkouts (plan_key);
alter table public.billing_checkouts enable row level security;
revoke all on public.billing_checkouts from public, anon, authenticated, service_role;
revoke all on sequence public.billing_checkouts_id_seq from public, anon, authenticated, service_role;

-- ---- Trial expiry: growth and premium features stop, collect/return never do.
create or replace function public._billing_block_reason(p_org uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare b public.org_billing;
begin
  select * into b from public.org_billing where org_id = p_org;
  if b.org_id is null then return null; end if;
  if b.suspended_at is not null or b.status = 'suspended' then return 'This organisation is suspended. Please contact AssetTap support.'; end if;
  if b.status = 'cancelled' then return 'The subscription has ended, so nothing new can be added. Collecting and returning equipment still works.'; end if;
  if b.status = 'trialing' and b.trial_ends_at is not null and now() > b.trial_ends_at then
    return 'Your free trial has ended, so nothing new can be added. Choose a plan to continue. Collecting and returning equipment still works.';
  end if;
  if b.status = 'past_due' and b.past_due_since is not null
     and now() > b.past_due_since + make_interval(days => public._billing_grace_days()) then
    return 'The last payment has not gone through, so nothing new can be added. Collecting and returning equipment still works.';
  end if;
  return null;
end;
$$;

-- ---- Asset limits are always per facility, using the facility's own plan (its own entitlement, else the organisation's plan).
create or replace function public._billing_check_asset(p_org uuid, p_facility uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_reason text;
  p public.plans;
  v_limit integer;
  v_count bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('assettap:limits:' || p_org::text, 0));
  v_reason := public._billing_block_reason(p_org);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'P0001', hint = 'billing_restricted'; end if;
  p := public._facility_plan(p_facility);
  v_limit := public._facility_asset_limit(p_facility);
  if v_limit is null then return; end if;
  select count(*) into v_count from public.assets where facility_id = p_facility and status <> 'retired';
  if v_count >= v_limit then
    raise exception 'Your % plan allows up to % active items at this facility. Upgrade the plan to add more.', p.name, v_limit
      using errcode = 'P0001', hint = 'upgrade_required',
        detail = jsonb_build_object('code', 'RESOURCE_LIMIT_REACHED', 'resource', 'assets', 'current', v_count, 'allowed', v_limit, 'plan', p.key,
          'upgrade_to', (select coalesce(jsonb_agg(x.key order by x.sort_order), '[]'::jsonb) from public.plans x
                         where x.is_public and x.sort_order > p.sort_order and (x.max_assets is null or x.max_assets > v_limit)))::text;
  end if;
end;
$$;

-- ---- Provisioning: an explicit, time-limited trial. One trial per organisation, ever (the row is never replaced).
create function public._provision_commercial_org(p_org uuid, p_plan text, p_interval text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare p public.plans; v_days integer;
begin
  select * into p from public.plans where key = p_plan and is_public;
  if p.key is null then raise exception 'Unknown plan'; end if;
  if p_interval is null or p_interval not in ('monthly', 'annual') then raise exception 'Unknown billing interval'; end if;
  v_days := coalesce((select int_value from public.commercial_settings where key = 'trial_days'), 30);
  insert into public.org_billing (org_id, plan_key, status, interval, trial_started_at, trial_ends_at)
    values (p_org, p.key, 'trialing', p_interval, now(), now() + make_interval(days => v_days))
    on conflict (org_id) do nothing;
  if not found then return; end if;
  insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
    select f.id, f.org_id, p.key, p_interval, 'trial' from public.facilities f where f.org_id = p_org on conflict (facility_id) do nothing;
  insert into public.billing_events (provider_event_id, org_id, type, outcome) values ('local:trial:' || p_org::text, p_org, 'trial_started', 'applied');
end;
$$;

-- A facility added later joins the organisation's plan (never the unlimited pilot).
create function public._facility_entitlement_default() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare b public.org_billing;
begin
  select * into b from public.org_billing where org_id = new.org_id;
  if b.org_id is not null and b.plan_key <> 'pilot' then
    insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
      values (new.id, new.org_id, b.plan_key, b.interval, case when b.status = 'trialing' then 'trial' else 'subscription' end)
      on conflict (facility_id) do nothing;
  end if;
  return new;
end;
$$;
create trigger facilities_entitlement_default after insert on public.facilities for each row execute function public._facility_entitlement_default();

-- ---- Sign-up: self-service organisations always start on a trial of the plan they picked (Essential if none was picked).
drop function public.create_organization_with_facility(text, text, text, integer);
create function public.create_organization_with_facility(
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
  perform pg_advisory_xact_lock(hashtextextended('assettap:org:' || v_user::text, 0));   -- two parallel calls cannot both pass the check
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
  perform pg_advisory_xact_lock(hashtextextended('assettap:org:' || v_admin::text, 0));   -- the same lock as self-service sign-up
  if exists (select 1 from public.memberships where user_id = v_admin) then raise exception 'That person already belongs to an organisation'; end if;
  if exists (select 1 from public.platform_admins where user_id = v_admin) then raise exception 'Choose the client''s administrator, not a platform operator'; end if;

  insert into public.organizations (name) values (v_org_name) returning id into v_org;
  insert into public.memberships (user_id, org_id, role) values (v_op, v_org, 'owner'), (v_admin, v_org, 'org_admin');
  insert into public.facilities (org_id, name, timezone) values (v_org, v_fac_name, p_timezone) returning id into v_fac;
  perform public._provision_commercial_org(v_org, 'starter', 'monthly');   -- never an unlimited default: a time-limited trial until the owner decides otherwise
  perform public._audit(v_org, null, 'client_created', v_org, 'Set up by the AssetTap team; the administrator was chosen at set-up');
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'client_created', v_org::text);
  return jsonb_build_object('org_id', v_org, 'facility_id', v_fac);
end;
$$;


-- ---- Offboarding also removes the new billing tables (the deletion function from 20261223 predates them).
create or replace function public.delete_organisation(p_org uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_org public.organizations;
  v_status text;
  n jsonb := '{}'::jsonb;
  c bigint;
begin
  select * into v_org from public.organizations where id = p_org;
  if v_org.id is null then raise exception 'Unknown organisation'; end if;
  if p_confirm_name is distinct from v_org.name then raise exception 'The organisation name does not match'; end if;
  select status into v_status from public.org_billing where org_id = p_org and plan_key <> 'pilot' and not (status = 'trialing' and stripe_subscription_id is null);   -- free trials and approved pilots have no paid subscription to cancel
  if v_status in ('active', 'trialing', 'past_due') then raise exception 'Cancel the subscription first'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_deleted', p_org::text);
  perform set_config('assettap.org_delete', p_org::text, true);
  -- Children before parents.
  delete from public.job_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('job_events', c);
  delete from public.jobs where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('jobs', c);
  delete from public.transfers where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('transfers', c);
  delete from public.custody where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('custody', c);
  delete from public.asset_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('asset_events', c);
  delete from public.maintenance_records where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_records', c);
  delete from public.maintenance_plans where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_plans', c);
  delete from public.notification_outbox where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('notification_outbox', c);
  delete from public.audit_log where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('audit_log', c);
  delete from public.billing_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('billing_events', c);
  delete from public.pin_attempts where facility_id in (select id from public.facilities where org_id = p_org);
  delete from public.kiosks where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('kiosks', c);
  delete from public.shifts where org_id = p_org;
  delete from public.facility_grants where org_id = p_org;
  delete from public.staff where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff', c);
  delete from public.assets where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('assets', c);
  delete from public.people where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('people', c);
  delete from public.memberships where org_id = p_org;
  delete from public.billing_checkouts where org_id = p_org;
  delete from public.entitlement_grants where org_id = p_org;
  delete from public.facility_entitlements where org_id = p_org;
  delete from public.org_billing where org_id = p_org;
  delete from public.facilities where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('facilities', c);
  delete from public.organizations where id = p_org;
  perform set_config('assettap.org_delete', '', true);
  return n;
end;
$$;

-- ---- Provider events now also keep every facility's entitlement in step (operator-set facilities are left alone).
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
  if p_status not in ('none', 'trialing', 'active', 'past_due', 'cancelled', 'suspended') then raise exception 'Bad status'; end if;
  if not exists (select 1 from public.plans where key = p_plan) then raise exception 'Unknown plan'; end if;
  if p_org is null or not exists (select 1 from public.organizations where id = p_org) then
    insert into public.billing_events (provider_event_id, org_id, type, outcome) values (p_event_id, null, left(p_type, 100), 'ignored_unknown_org');
    return 'ignored_unknown_org';
  end if;
  select * into b from public.org_billing where org_id = p_org for update;
  if b.org_id is not null and b.last_event_at is not null and p_event_created < b.last_event_at then
    v_outcome := 'ignored_old';
  else
    v_since := case when p_status = 'past_due' then coalesce(case when b.status = 'past_due' then b.past_due_since end, p_event_created) end;
    insert into public.org_billing (org_id, plan_key, status, interval, stripe_customer_id, stripe_subscription_id, current_period_end, past_due_since, last_event_at, updated_at)
      values (p_org, p_plan, p_status, p_interval, p_customer, p_subscription, p_period_end, v_since, p_event_created, now())
      on conflict (org_id) do update set plan_key = excluded.plan_key, status = excluded.status, interval = excluded.interval,
        stripe_customer_id = coalesce(excluded.stripe_customer_id, public.org_billing.stripe_customer_id),
        stripe_subscription_id = coalesce(excluded.stripe_subscription_id, public.org_billing.stripe_subscription_id),
        current_period_end = excluded.current_period_end, past_due_since = excluded.past_due_since,
        trial_ends_at = case when excluded.status = 'trialing' then public.org_billing.trial_ends_at else null end,
        pilot_approved_at = null,
        suspended_at = case when excluded.status = 'suspended' then coalesce(public.org_billing.suspended_at, now()) else public.org_billing.suspended_at end,   -- a payment never lifts a suspension
        last_event_at = excluded.last_event_at, updated_at = now();
    if p_plan <> 'pilot' then
      insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
        select f.id, f.org_id, p_plan, p_interval, case when p_status = 'trialing' then 'trial' else 'subscription' end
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

-- ---- Owner controls: the ONLY way an organisation is on the unlimited pilot, or has a complimentary plan or a longer trial.
create function public.platform_set_org_billing(p_org uuid, p_mode text, p_plan text, p_days integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown organisation'; end if;
  if char_length(v_reason) not between 5 and 200 then raise exception 'Give a reason of 5 to 200 characters'; end if;
  if p_mode = 'pilot' then
    insert into public.org_billing (org_id, plan_key, status, pilot_approved_at) values (p_org, 'pilot', 'active', now())
      on conflict (org_id) do update set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, past_due_since = null, pilot_approved_at = now(), updated_at = now();
    delete from public.facility_entitlements where org_id = p_org;
  elsif p_mode in ('trial', 'complimentary') then
    if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
    if p_mode = 'trial' then
      if p_days is null or p_days not between 1 and 90 then raise exception 'Choose 1 to 90 trial days'; end if;
      insert into public.org_billing (org_id, plan_key, status, trial_started_at, trial_ends_at) values (p_org, p_plan, 'trialing', now(), now() + make_interval(days => p_days))
        on conflict (org_id) do update set plan_key = p_plan, status = 'trialing', trial_started_at = coalesce(public.org_billing.trial_started_at, now()),
          trial_ends_at = now() + make_interval(days => p_days), past_due_since = null, pilot_approved_at = null, updated_at = now();
    else
      insert into public.org_billing (org_id, plan_key, status) values (p_org, p_plan, 'active')
        on conflict (org_id) do update set plan_key = p_plan, status = 'active', trial_ends_at = null, past_due_since = null, pilot_approved_at = null, updated_at = now();
    end if;
    insert into public.facility_entitlements (facility_id, org_id, plan_key, interval, source)
      select f.id, f.org_id, p_plan, null, case when p_mode = 'trial' then 'trial' else 'operator' end from public.facilities f where f.org_id = p_org and f.archived_at is null
      on conflict (facility_id) do update set plan_key = excluded.plan_key, source = excluded.source, effective_from = now(), updated_at = now();
  else
    raise exception 'Choose pilot, trial or complimentary';
  end if;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values ((select auth.uid()), 'org_billing_set', left(p_org::text || ' ' || p_mode || ' ' || coalesce(p_plan, '') || ': ' || v_reason, 200));
end;
$$;

-- Suspension is its own switch. Payments, renewals and recovery never change it; only an operator does, with a reason.
create function public.platform_set_suspension(p_org uuid, p_suspended boolean, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := trim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_suspended is null then raise exception 'Choose suspend or lift'; end if;
  if char_length(v_reason) not between 5 and 200 then raise exception 'Give a reason of 5 to 200 characters'; end if;
  if not exists (select 1 from public.org_billing where org_id = p_org) then raise exception 'Unknown organisation'; end if;
  update public.org_billing set suspended_at = case when p_suspended then coalesce(suspended_at, now()) end,
    status = case when not p_suspended and status = 'suspended' then 'active' else status end, updated_at = now() where org_id = p_org;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values ((select auth.uid()), 'org_suspension_set', left(p_org::text || ' ' || case when p_suspended then 'suspended' else 'lifted' end || ': ' || v_reason, 200));
end;
$$;

-- ---- What the dashboard and the website's status calls read. Billing owners only.
create function public.get_activation_status(p_org uuid) returns jsonb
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
    when b.org_id is null then 'not_set_up'
    when b.suspended_at is not null or b.status = 'suspended' then 'suspended'
    when b.status = 'cancelled' then 'cancelled'
    when b.plan_key = 'pilot' then 'pilot'
    when b.status = 'past_due' then case when public._billing_block_reason(p_org) is null then 'past_due_grace' else 'past_due_restricted' end
    when b.status = 'trialing' then case when public._billing_block_reason(p_org) is null then 'trial' else 'trial_ended' end
    when b.status = 'active' then 'active'
    else 'not_set_up' end;
  if v_pending.id is not null and v_state in ('trial', 'trial_ended', 'cancelled', 'not_set_up')
     and not (b.stripe_subscription_id is not null and b.last_event_at is not null and b.last_event_at >= v_pending.created_at) then
    v_state := 'processing';
  end if;
  return jsonb_build_object(
    'state', v_state, 'plan_key', p.key, 'plan_name', p.name, 'interval', b.interval, 'status', coalesce(b.status, 'none'),
    'trial_ends_at', b.trial_ends_at, 'current_period_end', b.current_period_end, 'past_due_since', b.past_due_since,
    'grace_ends_at', case when b.status = 'past_due' and b.past_due_since is not null then b.past_due_since + make_interval(days => public._billing_grace_days()) end,
    'restricted_reason', public._billing_block_reason(p_org),
    'has_payment_account', b.stripe_customer_id is not null,
    'pending_checkout', case when v_pending.id is not null then jsonb_build_object('plan', v_pending.plan_key, 'interval', v_pending.interval, 'started_at', v_pending.created_at) end,
    'facilities', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'plan_key', (public._facility_plan(f.id)).key, 'plan_name', (public._facility_plan(f.id)).name,
        'asset_limit', public._facility_asset_limit(f.id),
        'active_assets', (select count(*) from public.assets a where a.facility_id = f.id and a.status <> 'retired')) order by f.name)
      from public.facilities f where f.org_id = p_org and f.archived_at is null), '[]'::jsonb));
end;
$$;

-- The server records each checkout it starts (service role only), so the dashboard can say "processing".
create function public.record_billing_checkout(p_org uuid, p_session text, p_plan text, p_interval text, p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
  insert into public.billing_checkouts (org_id, provider_session_id, plan_key, interval, created_by) values (p_org, p_session, p_plan, p_interval, p_user)
    on conflict (provider_session_id) do nothing;
end;
$$;

-- The payment account id is never readable by the app roles; only the server can fetch it, to reuse the customer at checkout and for the portal.
create function public.billing_customer_id(p_org uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select stripe_customer_id from public.org_billing where org_id = p_org $$;

revoke all on function public.billing_customer_id(uuid), public._provision_commercial_org(uuid, text, text), public._facility_entitlement_default(),
  public.create_organization_with_facility(text, text, text, integer, text, text), public.platform_create_client(text, text, text, text),
  public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz), public._billing_block_reason(uuid), public._billing_check_asset(uuid, uuid),
  public.platform_set_org_billing(uuid, text, text, integer, text), public.get_activation_status(uuid), public.record_billing_checkout(uuid, text, text, text, uuid), public.platform_set_suspension(uuid, boolean, text),
  public.delete_organisation(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_organization_with_facility(text, text, text, integer, text, text), public.platform_create_client(text, text, text, text),
  public.platform_set_org_billing(uuid, text, text, integer, text), public.get_activation_status(uuid), public.platform_set_suspension(uuid, boolean, text) to authenticated;
grant execute on function public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz), public.record_billing_checkout(uuid, text, text, text, uuid), public.billing_customer_id(uuid) to service_role;
grant execute on function public.delete_organisation(uuid, text) to service_role;
