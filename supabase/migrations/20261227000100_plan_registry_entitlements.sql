-- AssetTap plan registry and facility entitlements (additive). Nothing here is connected to a payment provider.
-- Rules kept: staff collect/return/transfer/fault are NEVER touched by billing (only growth and premium features are).
-- An organisation with no billing row and no facility entitlement is on the free "pilot" and keeps every feature and has no limits.
-- Decisions applied (owner, 6 Dec 2026, "your recommendations"): NFC sign-in is Plus only for paying customers; grace period 7 days;
-- prices exclude GST; downgrades never delete anything.

-- ------------------------------------------------------------------ central settings (one place for commercial numbers)
create table public.commercial_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  int_value integer not null check (int_value >= 0),
  note text,
  updated_at timestamptz not null default now()
);
alter table public.commercial_settings enable row level security;
revoke all on public.commercial_settings from public, anon, authenticated, service_role;
insert into public.commercial_settings (key, int_value, note) values
  ('grace_days', 7, 'Days a failed payment keeps growth open before it is restricted'),
  ('trial_days', 30, 'Free trial length, no card required'),
  ('annual_discount_months', 2, 'Annual price equals this many months free');

create or replace function public._billing_grace_days() returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select int_value from public.commercial_settings where key = 'grace_days'), 7) $$;

-- ------------------------------------------------------------------ plan catalogue (prices in integer AUD cents, ex GST)
alter table public.plans
  add column version integer not null default 1 check (version >= 1),
  add column tax_treatment text not null default 'exclusive' check (tax_treatment in ('exclusive', 'inclusive')),
  add column sort_order integer not null default 0,
  add column is_public boolean not null default true,
  add column per_facility boolean not null default true;   -- true: limits apply to each facility separately

-- max_assets now means "active assets per facility". Staff are unlimited on every paid plan.
update public.plans set name = 'Pilot (free)', is_public = false, sort_order = 0, per_facility = false where key = 'pilot';
update public.plans set name = 'Essential', max_facilities = null, max_assets = 10, max_staff = null, max_kiosks = null,
  monthly_cents = 990, annual_cents = 9900, sort_order = 1 where key = 'starter';
update public.plans set name = 'Standard', max_facilities = null, max_assets = 30, max_staff = null, max_kiosks = null,
  monthly_cents = 1990, annual_cents = 19900, sort_order = 2 where key = 'professional';
update public.plans set name = 'Plus', max_facilities = null, max_assets = 100, max_staff = null, max_kiosks = null,
  monthly_cents = 3990, annual_cents = 39900, sort_order = 3 where key = 'business';
insert into public.plans (key, name, max_facilities, max_assets, max_staff, max_kiosks, monthly_cents, annual_cents, sort_order, is_public)
  values ('enterprise', 'Enterprise (custom)', null, null, null, null, 0, 0, 4, false);

-- Every price or limit ever published. Append-only, so a grandfathered customer can always be traced to what they agreed to.
create table public.plan_price_history (
  id bigint generated always as identity primary key,
  plan_key text not null references public.plans (key),
  version integer not null,
  monthly_cents integer not null check (monthly_cents >= 0),
  annual_cents integer not null check (annual_cents >= 0),
  max_assets integer,
  effective_from timestamptz not null default now(),
  unique (plan_key, version)
);
create index plan_price_history_plan_idx on public.plan_price_history (plan_key);
alter table public.plan_price_history enable row level security;
revoke all on public.plan_price_history from public, anon, authenticated, service_role;
revoke all on sequence public.plan_price_history_id_seq from public, anon, authenticated, service_role;
insert into public.plan_price_history (plan_key, version, monthly_cents, annual_cents, max_assets)
  select key, version, monthly_cents, annual_cents, max_assets from public.plans;
create function public._plan_price_history_immutable() returns trigger language plpgsql set search_path = public, pg_temp
as $$ begin raise exception 'plan_price_history is append-only'; end; $$;
create trigger plan_price_history_no_change before update or delete on public.plan_price_history for each row execute function public._plan_price_history_immutable();
create trigger plan_price_history_no_truncate before truncate on public.plan_price_history for each statement execute function public._plan_price_history_immutable();

-- ------------------------------------------------------------------ features and which plans include them
create table public.features (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null,
  description text not null,
  -- roadmap: not built. implemented: built, tested, not switched on. enabled: live. Only 'enabled' features are ever granted.
  release_status text not null check (release_status in ('roadmap', 'implemented', 'enabled')),
  sort_order integer not null default 0
);
create table public.plan_features (
  plan_key text not null references public.plans (key),
  feature_key text not null references public.features (key),
  primary key (plan_key, feature_key)
);
create index plan_features_feature_idx on public.plan_features (feature_key);
alter table public.features enable row level security;
alter table public.plan_features enable row level security;
revoke all on public.features, public.plan_features from public, anon, authenticated, service_role;

insert into public.features (key, name, description, release_status, sort_order) values
  ('qr_collect_return', 'QR collection and return', 'Scan a label to collect or return equipment', 'enabled', 1),
  ('equipment_exchange', 'Equipment exchange', 'Hand equipment directly to another person', 'enabled', 2),
  ('fault_reporting', 'Fault reporting', 'Report a fault and see it on the board', 'enabled', 3),
  ('equipment_history', 'Equipment history', 'Who had what and when', 'enabled', 4),
  ('manager_dashboard', 'Manager dashboard', 'The live board and reports', 'enabled', 5),
  ('standard_support', 'Standard support', 'Support by e-mail in business hours', 'enabled', 6),
  ('bulk_import', 'Bulk asset registration', 'Add many items at once from a file', 'enabled', 7),
  ('bulk_qr_print', 'Bulk QR printing', 'Print all labels in one go', 'enabled', 8),
  ('nfc_signin', 'NFC staff sign-in', 'Tap a staff badge, then enter a PIN', 'enabled', 9),
  ('advanced_analytics', 'Advanced analytics', 'Deeper reports and trends', 'roadmap', 10),
  ('priority_support', 'Priority support', 'Faster support response', 'enabled', 11);

insert into public.plan_features (plan_key, feature_key)
  select p.key, f.key from public.plans p cross join public.features f
  where f.key in ('qr_collect_return', 'equipment_exchange', 'fault_reporting', 'equipment_history', 'manager_dashboard', 'standard_support')
    and p.key in ('starter', 'professional', 'business', 'enterprise', 'pilot');
insert into public.plan_features (plan_key, feature_key)
  select p.key, f.key from public.plans p cross join public.features f
  where f.key in ('bulk_import', 'bulk_qr_print') and p.key in ('professional', 'business', 'enterprise', 'pilot');
insert into public.plan_features (plan_key, feature_key)
  select p.key, f.key from public.plans p cross join public.features f
  where f.key in ('nfc_signin', 'advanced_analytics', 'priority_support') and p.key in ('business', 'enterprise', 'pilot');

-- ------------------------------------------------------------------ one entitlement per facility
create table public.facility_entitlements (
  facility_id uuid primary key references public.facilities (id),
  org_id uuid not null references public.organizations (id),
  plan_key text not null references public.plans (key),
  interval text check (interval in ('monthly', 'annual')),
  effective_from timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index facility_entitlements_org_idx on public.facility_entitlements (org_id);
create index facility_entitlements_plan_idx on public.facility_entitlements (plan_key);
alter table public.facility_entitlements enable row level security;
create policy facility_entitlements_read on public.facility_entitlements for select to authenticated
  using (org_id in (select public.orgs_with_permission('manage_billing')));
revoke all on public.facility_entitlements from public, anon, authenticated, service_role;
grant select on public.facility_entitlements to authenticated;

-- Owner-approved extras: more assets, or a premium feature for a limited time. Never deleted; ended by revoking.
create table public.entitlement_grants (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null references public.facilities (id),
  kind text not null check (kind in ('feature', 'extra_assets')),
  feature_key text references public.features (key),
  amount integer check (amount is null or amount between 1 and 10000),
  reason text not null check (char_length(reason) between 5 and 300),
  granted_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check ((kind = 'feature' and feature_key is not null and amount is null) or (kind = 'extra_assets' and feature_key is null and amount is not null)),
  check (expires_at > created_at)
);
create index entitlement_grants_facility_idx on public.entitlement_grants (facility_id);
create index entitlement_grants_org_idx on public.entitlement_grants (org_id);
create index entitlement_grants_feature_idx on public.entitlement_grants (feature_key);
alter table public.entitlement_grants enable row level security;
revoke all on public.entitlement_grants from public, anon, authenticated, service_role;
create function public._grants_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then raise exception 'entitlement_grants cannot be deleted'; end if;
  if old.revoked_at is not null or new.revoked_at is null
     or (to_jsonb(new) - 'revoked_at') is distinct from (to_jsonb(old) - 'revoked_at') then
    raise exception 'A grant can only be ended, not changed';
  end if;
  return new;
end;
$$;
create trigger entitlement_grants_guard before update or delete on public.entitlement_grants for each row execute function public._grants_guard();

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended'));

-- ------------------------------------------------------------------ lookups used by enforcement
-- Which plan applies to this facility: its own entitlement, else the organisation's billing plan, else the free pilot.
create function public._facility_plan(p_facility uuid) returns public.plans
language sql stable security definer set search_path = public, pg_temp
as $$
  select pl.* from public.plans pl where pl.key = coalesce(
    (select e.plan_key from public.facility_entitlements e where e.facility_id = p_facility),
    (select b.plan_key from public.facilities f join public.org_billing b on b.org_id = f.org_id where f.id = p_facility),
    'pilot');
$$;

-- Active asset limit for a facility (null = unlimited): plan allowance plus unexpired extra-asset grants.
create function public._facility_asset_limit(p_facility uuid) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when p.max_assets is null then null
    else p.max_assets + coalesce((select sum(g.amount) from public.entitlement_grants g
      where g.facility_id = p_facility and g.kind = 'extra_assets' and g.revoked_at is null and g.expires_at > now()), 0)::integer end
  from public._facility_plan(p_facility) p;
$$;

-- Does this facility have the feature right now? Pilot keeps everything. A paid facility needs the plan (or an unexpired grant),
-- the feature must be enabled, and the subscription must not be restricted.
create function public._facility_has_feature(p_facility uuid, p_feature text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  p public.plans;
  v_status text;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  if v_org is null then return false; end if;
  p := public._facility_plan(p_facility);
  if p.key = 'pilot' then return true; end if;
  if not exists (select 1 from public.features where key = p_feature and release_status = 'enabled') then return false; end if;
  if public._billing_block_reason(v_org) is not null then return false; end if;
  return exists (select 1 from public.plan_features where plan_key = p.key and feature_key = p_feature)
      or exists (select 1 from public.entitlement_grants g where g.facility_id = p_facility and g.kind = 'feature'
                 and g.feature_key = p_feature and g.revoked_at is null and g.expires_at > now());
end;
$$;

-- For managers and the app: may this facility use the feature?
create function public.facility_has_feature(p_facility uuid, p_feature text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  if v_org is null or v_org not in (select public.my_orgs()) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return public._facility_has_feature(p_facility, p_feature);
end;
$$;

create function public._require_feature(p_facility uuid, p_feature text) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare f public.features; p public.plans;
begin
  if public._facility_has_feature(p_facility, p_feature) then return; end if;
  select * into f from public.features where key = p_feature;
  p := public._facility_plan(p_facility);
  raise exception '% is not included in your % plan. Upgrade the plan to use it.', coalesce(f.name, 'This feature'), p.name
    using errcode = 'P0001', hint = 'upgrade_required',
      detail = jsonb_build_object('code', 'feature_locked', 'feature', p_feature, 'plan', p.key)::text;
end;
$$;

-- ------------------------------------------------------------------ limits, now lock-safe and structured
-- One lock per organisation serialises every growth insert, so two at once can never both slip past a limit.
create function public._billing_check_asset(p_org uuid, p_facility uuid) returns void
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
  if v_reason is not null then raise exception '%', v_reason using errcode = 'P0001'; end if;
  if exists (select 1 from public.facility_entitlements where facility_id = p_facility) then
    p := public._facility_plan(p_facility);
    v_limit := public._facility_asset_limit(p_facility);
    select count(*) into v_count from public.assets where facility_id = p_facility and status <> 'retired';
    if v_limit is not null and v_count >= v_limit then
      raise exception 'Your % plan allows up to % active items at this facility. Upgrade the plan to add more.', p.name, v_limit
        using errcode = 'P0001', hint = 'upgrade_required',
          detail = jsonb_build_object('code', 'limit_reached', 'resource', 'assets', 'current', v_count, 'limit', v_limit, 'plan', p.key)::text;
    end if;
    return;
  end if;
  select pl.* into p from public.org_billing b join public.plans pl on pl.key = b.plan_key where b.org_id = p_org;
  if p.key is null or p.max_assets is null then return; end if;   -- pilot, or an unlimited plan
  select count(*) into v_count from public.assets where org_id = p_org and status <> 'retired';
  if v_count >= p.max_assets then
    raise exception 'Your % plan allows up to % items. Upgrade the plan to add more.', p.name, p.max_assets
      using errcode = 'P0001', hint = 'upgrade_required',
        detail = jsonb_build_object('code', 'limit_reached', 'resource', 'assets', 'current', v_count, 'limit', p.max_assets, 'plan', p.key)::text;
  end if;
end;
$$;

create or replace function public._billing_enforce() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_reason text;
  p public.plans;
  v_limit integer;
  v_count bigint;
  v_what text;
  v_res text;
begin
  if tg_table_name = 'assets' then
    perform public._billing_check_asset(new.org_id, new.facility_id);
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:limits:' || new.org_id::text, 0));
  v_reason := public._billing_block_reason(new.org_id);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'P0001'; end if;
  select pl.* into p from public.org_billing b join public.plans pl on pl.key = b.plan_key where b.org_id = new.org_id;
  if p.key is null then return new; end if;   -- no billing row: pilot, unlimited
  if tg_table_name = 'staff' then
    v_limit := p.max_staff; v_what := 'staff'; v_res := 'staff';
    select count(*) into v_count from public.staff where org_id = new.org_id and active;
  elsif tg_table_name = 'facilities' then
    v_limit := p.max_facilities; v_what := 'facilities'; v_res := 'facilities';
    select count(*) into v_count from public.facilities where org_id = new.org_id and archived_at is null;
  else
    v_limit := p.max_kiosks; v_what := 'tablets'; v_res := 'kiosks';
    select count(*) into v_count from public.kiosks where org_id = new.org_id and revoked_at is null;
  end if;
  if v_limit is not null and v_count >= v_limit then
    raise exception 'Your % plan allows up to % %. Upgrade the plan to add more.', p.name, v_limit, v_what
      using errcode = 'P0001', hint = 'upgrade_required',
        detail = jsonb_build_object('code', 'limit_reached', 'resource', v_res, 'current', v_count, 'limit', v_limit, 'plan', p.key)::text;
  end if;
  return new;
end;
$$;

-- Bringing a retired item back, or moving an item to another facility, counts as growth for the receiving facility.
create function public._billing_enforce_asset_update() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.status <> 'retired' and (old.status = 'retired' or old.facility_id is distinct from new.facility_id) then
    perform public._billing_check_asset(new.org_id, new.facility_id);
  end if;
  return new;
end;
$$;
create trigger assets_billing_update before update of status, facility_id on public.assets
  for each row execute function public._billing_enforce_asset_update();

-- ------------------------------------------------------------------ premium features checked in the database
create or replace function public.create_assets_bulk(p_facility_id uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_fac public.facilities;
  v_row jsonb;
  v_name text;
  v_cat text;
  v_asset public.assets;
  v_created integer := 0;
  v_skipped integer := 0;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_assets');
  perform public._require_feature(v_fac.id, 'bulk_import');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Import must contain between 1 and 500 items';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_name := trim(coalesce(v_row->>'name', ''));
    v_cat := trim(coalesce(v_row->>'category', ''));
    if char_length(v_name) not between 1 and 120 then raise exception 'Invalid item name in file'; end if;
    if char_length(v_cat) > 60 then raise exception 'Invalid category in file'; end if;
    if v_name ~ '[[:cntrl:]]' or v_cat ~ '[[:cntrl:]]' then raise exception 'Invalid characters in file'; end if;
    if exists (select 1 from public.assets a where a.facility_id = v_fac.id and a.status <> 'retired' and lower(a.name) = lower(v_name) and lower(a.category) = lower(v_cat)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
      values (v_fac.org_id, v_fac.id, v_name, v_cat, public._new_short_code(v_fac.id), public._new_qr_token())
      returning * into v_asset;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, (select auth.uid()), 'created');
    v_created := v_created + 1;
  end loop;
  perform public._audit(v_fac.org_id, v_fac.id, 'assets_bulk_imported', v_fac.id, v_created || ' added, ' || v_skipped || ' skipped');
  return jsonb_build_object('created', v_created, 'skipped', v_skipped);
end;
$$;

-- Badge sign-in: the facility switch can only be turned on when the plan includes it, and a downgrade stops badge use at once
-- (PIN sign-in with an Employee ID is never affected).
create or replace function public.resolve_badge(p_facility_id uuid, p_badge_hash text, p_source_key text, p_kiosk_id uuid default null) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_person public.people;
  v_source text;
  v_now timestamptz;
  v_blocked jsonb;
  v_subject text := 'badge:' || gen_random_uuid()::text;   -- unique, so only the per-place counter applies to unknown badges
begin
  if p_badge_hash is null or p_badge_hash !~ '^[0-9a-f]{64}$' then return public._fail('bad_request', 'Invalid request.'); end if;
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then return public._fail('bad_request', 'Invalid request.'); end if;
  if p_kiosk_id is not null then
    if not exists (select 1 from public.kiosks k where k.id = p_kiosk_id and k.facility_id = v_fac.id and k.revoked_at is null and k.token_hash is not null) then
      return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
    end if;
    v_source := 'kiosk:' || p_kiosk_id::text;
  else
    v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  v_now := clock_timestamp();
  v_blocked := public._signin_blocked(v_fac.id, v_source, v_subject, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and p.badge_hash = p_badge_hash and p.credential_state = 'active' and p.employee_ref is not null;
  if v_fac.badge_signin is not true or v_person.id is null or not public._facility_has_feature(v_fac.id, 'nfc_signin') then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, false, v_subject);
    return public._fail('invalid_pin', 'That badge or PIN didn''t work. Try again, or sign in with your Employee ID.');
  end if;
  return jsonb_build_object('ok', true, 'employee_ref', lower(v_person.employee_ref));
end;
$$;

create function public._badge_switch_gate() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.badge_signin is true and old.badge_signin is distinct from true then perform public._require_feature(new.id, 'nfc_signin'); end if;
  return new;
end;
$$;
create trigger facilities_badge_gate before update of badge_signin on public.facilities for each row execute function public._badge_switch_gate();

-- ------------------------------------------------------------------ public catalogue (no secrets; the website and billing page read this)
create function public.get_plan_catalogue() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'trial_days', (select int_value from public.commercial_settings where key = 'trial_days'),
    'grace_days', public._billing_grace_days(),
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'key', p.key, 'name', p.name, 'version', p.version, 'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
        'tax_treatment', p.tax_treatment, 'active_assets_per_facility', p.max_assets, 'staff', 'unlimited',
        'features', (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'release_status', f.release_status) order by f.sort_order), '[]'::jsonb)
                     from public.plan_features pf join public.features f on f.key = pf.feature_key where pf.plan_key = p.key))
        order by p.sort_order) from public.plans p where p.is_public), '[]'::jsonb));
$$;

-- ------------------------------------------------------------------ operator controls (owner console only; each audited)
create function public.platform_set_facility_plan(p_facility uuid, p_plan text, p_interval text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Unknown facility'; end if;
  if not exists (select 1 from public.plans where key = p_plan) then raise exception 'Unknown plan'; end if;
  if p_interval is not null and p_interval not in ('monthly', 'annual') then raise exception 'Unknown billing interval'; end if;
  insert into public.facility_entitlements (facility_id, org_id, plan_key, interval) values (v_fac.id, v_fac.org_id, p_plan, p_interval)
    on conflict (facility_id) do update set plan_key = excluded.plan_key, interval = excluded.interval, effective_from = now(), updated_at = now();
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'facility_plan_set', left(v_fac.id::text || ' ' || p_plan, 200));
end;
$$;

create function public.platform_add_grant(p_facility uuid, p_kind text, p_feature text, p_amount integer, p_reason text, p_expires_at timestamptz) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac public.facilities; v_id uuid;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Unknown facility'; end if;
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '400 days' then raise exception 'Choose an end date within the next 400 days'; end if;
  if p_kind = 'feature' and not exists (select 1 from public.features where key = p_feature and release_status = 'enabled') then
    raise exception 'That feature is not available to grant';
  end if;
  insert into public.entitlement_grants (org_id, facility_id, kind, feature_key, amount, reason, granted_by, expires_at)
    values (v_fac.org_id, v_fac.id, p_kind, case when p_kind = 'feature' then p_feature end, case when p_kind = 'extra_assets' then p_amount end,
            trim(coalesce(p_reason, '')), (select auth.uid()), p_expires_at) returning id into v_id;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'grant_added', left(v_id::text || ' ' || p_kind, 200));
  return v_id;
end;
$$;

create function public.platform_end_grant(p_grant uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  update public.entitlement_grants set revoked_at = now() where id = p_grant and revoked_at is null;
  if not found then raise exception 'No active grant with that id'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'grant_ended', left(p_grant::text, 200));
end;
$$;

revoke all on function public._billing_grace_days(), public._plan_price_history_immutable(), public._grants_guard(),
  public._facility_plan(uuid), public._facility_asset_limit(uuid), public._facility_has_feature(uuid, text), public.facility_has_feature(uuid, text),
  public._require_feature(uuid, text), public._billing_check_asset(uuid, uuid), public._billing_enforce(), public._billing_enforce_asset_update(),
  public.create_assets_bulk(uuid, jsonb), public.resolve_badge(uuid, text, text, uuid), public._badge_switch_gate(), public.get_plan_catalogue(),
  public.platform_set_facility_plan(uuid, text, text), public.platform_add_grant(uuid, text, text, integer, text, timestamptz), public.platform_end_grant(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.facility_has_feature(uuid, text), public.create_assets_bulk(uuid, jsonb),
  public.platform_set_facility_plan(uuid, text, text), public.platform_add_grant(uuid, text, text, integer, text, timestamptz), public.platform_end_grant(uuid) to authenticated;
grant execute on function public.get_plan_catalogue() to authenticated, service_role;   -- never anon: the website route reads it server-side
grant execute on function public.resolve_badge(uuid, text, text, uuid) to service_role;
