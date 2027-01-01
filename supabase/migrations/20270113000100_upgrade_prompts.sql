-- Upgrade prompts: the backend for "you could do this on a bigger plan" nudges (10 Dec 2026).
-- Additive and forward-only. Nothing here changes what any plan includes, what anyone is charged or who may do what.
--   1. upgrade_options(facility): what is locked on this facility's plan, the cheapest plan that unlocks each feature, and item-limit usage.
--   2. upgrade_requests + upgrade_request_create / upgrade_requests_list: a manager who cannot change the plan asks the owner.
--      The request is recorded and audited; an e-mail to the owner follows once the transactional e-mail provider is chosen.
-- Returns, collections and every safety function are untouched.

-- One more administrative action in the audit log.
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
  'asset_hold_released', 'staff_passkeys_revoked', 'upgrade_requested'));

-- ------------------------------------------------------------------ requests to upgrade
create table public.upgrade_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  facility_id uuid not null references public.facilities (id) on delete cascade,
  kind text not null check (kind in ('feature', 'limit')),
  feature_key text references public.features (key),
  requested_by uuid not null,
  requested_email text check (requested_email is null or char_length(requested_email) <= 254),
  created_at timestamptz not null default now(),
  check ((kind = 'feature') = (feature_key is not null))
);
create index upgrade_requests_org_idx on public.upgrade_requests (org_id, created_at desc);
create index upgrade_requests_who_idx on public.upgrade_requests (facility_id, requested_by, created_at desc);
create index upgrade_requests_feature_idx on public.upgrade_requests (feature_key) where feature_key is not null;
alter table public.upgrade_requests enable row level security;
revoke all on public.upgrade_requests from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ what could this facility unlock?
-- Any manager who can see the facility may call this: it only describes the plan table (public prices) and the facility's own usage.
-- A feature appears only when a higher public plan includes it and this plan does not, so a restricted (unpaid) account never sees its own
-- features listed as "locked", and features that no plan includes yet are never offered.
create function public.upgrade_options(p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  cur public.plans;
  nxt public.plans;
  v_can boolean;
  v_locked jsonb := '[]'::jsonb;
  v_limit integer;
  v_active integer;
  v_paused integer;
  v_requested jsonb;
begin
  select org_id into v_org from public.facilities where id = p_facility and archived_at is null;
  if v_org is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_org, p_facility, 'view');
  cur := public._facility_plan(p_facility);
  v_can := v_org in (select public.orgs_with_permission('manage_billing'));
  if cur.key <> 'pilot' then
    select * into nxt from public.plans where is_public and sort_order > cur.sort_order order by sort_order limit 1;
    select coalesce(jsonb_agg(x.j order by x.so, x.k), '[]'::jsonb) into v_locked from (
      select ft.sort_order as so, ft.key as k, jsonb_build_object(
               'key', ft.key, 'name', ft.name, 'description', ft.description,
               'unlocked_by', jsonb_build_object('plan', up.key, 'name', up.name,
                                                 'monthly_cents', public._plan_price(up.key, 'monthly'), 'annual_cents', public._plan_price(up.key, 'annual'))) as j
        from public.features ft
        join lateral (select pl.* from public.plan_features pf join public.plans pl on pl.key = pf.plan_key
                       where pf.feature_key = ft.key and pl.is_public and pl.sort_order > cur.sort_order
                       order by pl.sort_order limit 1) up on true
       where ft.release_status = 'enabled'
         and not exists (select 1 from public.plan_features c where c.plan_key = cur.key and c.feature_key = ft.key)
         and not exists (select 1 from public.entitlement_grants g where g.facility_id = p_facility and g.kind = 'feature'
                          and g.feature_key = ft.key and g.revoked_at is null and g.expires_at > now())) x;
  end if;
  v_limit := public._facility_asset_limit(p_facility);
  select count(*) filter (where plan_disabled_at is null), count(*) filter (where plan_disabled_at is not null)
    into v_active, v_paused from public.assets where facility_id = p_facility and status <> 'retired';
  select coalesce(jsonb_agg(distinct coalesce(feature_key, 'limit')), '[]'::jsonb) into v_requested
    from public.upgrade_requests where facility_id = p_facility and requested_by = (select auth.uid()) and created_at > now() - interval '7 days';
  return jsonb_build_object(
    'current', jsonb_build_object('plan', cur.key, 'name', cur.name),
    'next_plan', case when nxt.key is null then null
                      else jsonb_build_object('plan', nxt.key, 'name', nxt.name,
                                              'monthly_cents', public._plan_price(nxt.key, 'monthly'), 'annual_cents', public._plan_price(nxt.key, 'annual')) end,
    'can_upgrade', v_can,
    'restricted', public._billing_block_reason(v_org) is not null,
    'locked_features', v_locked,
    'usage', jsonb_build_object('limit', v_limit, 'active', v_active, 'paused', v_paused,
                                'near_limit', coalesce(v_limit is not null and v_active * 100 >= v_limit * 80, false),
                                'at_limit', coalesce(v_limit is not null and v_active >= v_limit, false)),
    'requested', v_requested);
end;
$$;

-- ------------------------------------------------------------------ ask the owner to upgrade
-- Statuses: recorded, already_requested (this person already asked about this in the last 7 days), rate_limited (10 a day),
-- can_upgrade (this person can change the plan themselves, so nothing is recorded), not_needed (nothing to unlock).
create function public.upgrade_request_create(p_facility uuid, p_feature text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_kind text;
  v_name text;
  v_uid uuid := (select auth.uid());
  cur public.plans;
begin
  select org_id into v_org from public.facilities where id = p_facility and archived_at is null;
  if v_org is null or v_uid is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_org, p_facility, 'view');
  if v_org in (select public.orgs_with_permission('manage_billing')) then return jsonb_build_object('status', 'can_upgrade'); end if;
  cur := public._facility_plan(p_facility);
  if p_feature is null then
    v_kind := 'limit'; v_name := 'a higher item limit';
    if cur.key = 'pilot' or not exists (select 1 from public.plans where is_public and sort_order > cur.sort_order) then
      return jsonb_build_object('status', 'not_needed');
    end if;
  else
    v_kind := 'feature';
    select name into v_name from public.features where key = p_feature and release_status = 'enabled';
    if v_name is null then raise exception 'Unknown feature'; end if;
    if cur.key = 'pilot'
       or exists (select 1 from public.plan_features c where c.plan_key = cur.key and c.feature_key = p_feature)
       or not exists (select 1 from public.plan_features pf join public.plans pl on pl.key = pf.plan_key
                       where pf.feature_key = p_feature and pl.is_public and pl.sort_order > cur.sort_order) then
      return jsonb_build_object('status', 'not_needed');
    end if;
  end if;
  if exists (select 1 from public.upgrade_requests where facility_id = p_facility and requested_by = v_uid and kind = v_kind
              and feature_key is not distinct from p_feature and created_at > now() - interval '7 days') then
    return jsonb_build_object('status', 'already_requested');
  end if;
  if (select count(*) from public.upgrade_requests where requested_by = v_uid and created_at > now() - interval '1 day') >= 10 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  insert into public.upgrade_requests (org_id, facility_id, kind, feature_key, requested_by, requested_email)
  values (v_org, p_facility, v_kind, p_feature, v_uid, public._actor_email());
  perform public._audit(v_org, p_facility, 'upgrade_requested', null, 'Asked for ' || v_name);
  return jsonb_build_object('status', 'recorded');
end;
$$;

-- Requests from the last 30 days, for the people who can change the plan.
create function public.upgrade_requests_list(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'facility', f.name, 'kind', r.kind, 'feature', ft.name, 'requested_by', r.requested_email, 'created_at', r.created_at)
      order by r.created_at desc)
    from (select * from public.upgrade_requests where org_id = p_org and created_at > now() - interval '30 days' order by created_at desc limit 50) r
    join public.facilities f on f.id = r.facility_id
    left join public.features ft on ft.key = r.feature_key), '[]'::jsonb);
end;
$$;

-- What the server needs to ask Stripe "what would this upgrade cost today?": the subscription and how many facilities are billed.
-- Service role only, like plan_change_request_info; the caller has already been checked for the billing permission.
create function public.upgrade_quote_info(p_org uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('subscription', b.stripe_subscription_id, 'status', b.status,
                            'quantity', greatest((select count(*) from public.facilities f where f.org_id = p_org and f.archived_at is null), 1))
    from public.org_billing b where b.org_id = p_org;
$$;

revoke all on function public.upgrade_options(uuid), public.upgrade_request_create(uuid, text), public.upgrade_requests_list(uuid), public.upgrade_quote_info(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.upgrade_quote_info(uuid) to service_role;
grant execute on function public.upgrade_options(uuid), public.upgrade_request_create(uuid, text), public.upgrade_requests_list(uuid) to authenticated;
