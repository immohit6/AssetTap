-- Stage 2 (plan and feature builder), part 1: the feature catalogue (D-059).
-- Every feature has one of six states, a category, optional dependencies and an audit trail. Only features that are AVAILABLE can be put on a
-- public plan; "core" features (returns, history) can never be taken away from anyone. Additive: the old `release_status` column stays and is
-- kept in step with the new state by a trigger, so every existing function, page and test keeps working unchanged.
--   state             release_status   meaning
--   development       roadmap           being built, nobody can have it
--   internal_testing  implemented       built, being tested by us, nobody can have it
--   pilot             enabled           works; given only to chosen facilities (grants), custom plans or the pilot plan, never a public plan
--   available         enabled           works; may be on public plans
--   deprecated        enabled           still works for whoever has it; cannot be added to any plan
--   disabled          implemented       switched off for everyone (kill switch)

alter table public.features
  add column category text not null default 'general' check (char_length(category) between 2 and 40),
  add column state text,
  add column core boolean not null default false;

update public.features set state = case release_status when 'enabled' then 'available' when 'implemented' then 'internal_testing' else 'development' end;
alter table public.features alter column state set not null;
alter table public.features add constraint features_state_check check (state in ('development', 'internal_testing', 'pilot', 'available', 'deprecated', 'disabled'));
-- A core feature can only ever be available or deprecated (still working): it is never switched off or hidden.
alter table public.features add constraint features_core_check check (not core or state in ('available', 'deprecated'));

-- Categories and the two core features (never gateable: returns and history access, D-059).
update public.features set category = 'Equipment' where key in ('qr_collect_return', 'equipment_exchange', 'equipment_history');
update public.features set category = 'Faults' where key = 'fault_reporting';
update public.features set category = 'Management' where key in ('manager_dashboard', 'bulk_import', 'bulk_qr_print');
update public.features set category = 'Access' where key = 'nfc_signin';
update public.features set category = 'Insights' where key = 'advanced_analytics';
update public.features set category = 'Support' where key in ('standard_support', 'priority_support');
update public.features set core = true where key in ('qr_collect_return', 'equipment_history');

-- Keep the legacy column in step with the state (the owner's split, 7 Dec 2026: the existing ten stay available; analytics stays in development).
create function public._features_sync_release_status() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  new.release_status := case new.state
    when 'available' then 'enabled' when 'deprecated' then 'enabled' when 'pilot' then 'enabled'
    when 'internal_testing' then 'implemented' when 'disabled' then 'implemented' else 'roadmap' end;
  return new;
end;
$$;
create trigger features_sync_release_status before insert or update of state on public.features for each row execute function public._features_sync_release_status();

-- New catalogue entries for capabilities that already exist in the product. They are recorded, not gated: no function checks them yet, so
-- nothing a customer can do today changes (gating them would take away what paying customers use now, which is the owner's call).
insert into public.features (key, name, description, release_status, sort_order, category, state) values
  ('shift_handover', 'Shift handover', 'Each person confirms their side of a shift handover', 'enabled', 12, 'Equipment', 'available'),
  ('kiosk_mode', 'Shared tablet', 'A shared tablet at the dock for collecting and returning', 'enabled', 13, 'Access', 'available'),
  ('dock_allocation', 'Equipment dock', 'Reserve and allocate equipment at a dock station', 'enabled', 14, 'Equipment', 'pilot'),
  ('inspections', 'Inspections', 'Scheduled checks with a pass or fail record', 'enabled', 15, 'Compliance', 'pilot');

-- Available new features are on every plan; pilot ones only on the pilot plan.
insert into public.plan_features (plan_key, feature_key)
  select p.key, f.key from public.plans p cross join public.features f
  where f.key in ('shift_handover', 'kiosk_mode') and p.key in ('starter', 'professional', 'business', 'enterprise', 'pilot')
  on conflict do nothing;
insert into public.plan_features (plan_key, feature_key)
  select 'pilot', f.key from public.features f where f.key in ('dock_allocation', 'inspections')
  on conflict do nothing;

-- ------------------------------------------------------------------ dependencies
create table public.feature_dependencies (
  feature_key text not null references public.features (key),
  requires_key text not null references public.features (key),
  primary key (feature_key, requires_key),
  check (feature_key <> requires_key)
);
create index feature_dependencies_requires_idx on public.feature_dependencies (requires_key);
alter table public.feature_dependencies enable row level security;
revoke all on public.feature_dependencies from public, anon, authenticated, service_role;
-- Bulk QR printing needs the items to exist first; the shared tablet needs QR collection.
insert into public.feature_dependencies (feature_key, requires_key) values ('bulk_qr_print', 'bulk_import'), ('kiosk_mode', 'qr_collect_return'), ('dock_allocation', 'kiosk_mode');

-- ------------------------------------------------------------------ audit trail of state changes (append-only)
create function public._append_only_ledger() returns trigger language plpgsql set search_path = public, pg_temp
as $$ begin raise exception 'This record is append-only'; end; $$;
create table public.feature_events (
  id bigint generated always as identity primary key,
  feature_key text not null references public.features (key),
  from_state text not null,
  to_state text not null,
  reason text not null check (char_length(reason) between 5 and 300),
  actor_user_id uuid not null,
  created_at timestamptz not null default now()
);
create index feature_events_feature_idx on public.feature_events (feature_key, created_at desc);
alter table public.feature_events enable row level security;
revoke all on public.feature_events from public, anon, authenticated, service_role;
revoke all on sequence public.feature_events_id_seq from public, anon, authenticated, service_role;
create trigger feature_events_no_change before update or delete on public.feature_events for each row execute function public._append_only_ledger();
create trigger feature_events_no_truncate before truncate on public.feature_events for each statement execute function public._append_only_ledger();

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled', 'plan_version_migration', 'revenue_viewed',
                    'feature_state_changed', 'feature_edited', 'feature_dependencies_set'));

-- ------------------------------------------------------------------ the rules, in the database (not in the page)
-- A feature may only be ADDED to a plan if its state allows it.
-- Public plan: available only. Non-public plan (custom, enterprise, pilot): available or pilot. Nothing else, ever.
create function public._plan_features_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.features; p public.plans;
begin
  if tg_op = 'DELETE' then
    select * into f from public.features where key = old.feature_key;
    if f.core then raise exception '% is a core feature. It can never be removed from a plan.', f.name; end if;
    return old;
  end if;
  select * into f from public.features where key = new.feature_key;
  select * into p from public.plans where key = new.plan_key;
  if p.is_public and f.state <> 'available' then
    raise exception '% is not available yet, so it cannot be on a public plan.', f.name;
  end if;
  if not p.is_public and f.state not in ('available', 'pilot') then
    raise exception '% is not ready to be given to anyone (it is %).', f.name, replace(f.state, '_', ' ');
  end if;
  return new;
end;
$$;
-- Existing rows are left alone (advanced analytics is on three plans while still in development, as before); the guard governs every new row.
create trigger plan_features_guard before insert or delete on public.plan_features for each row execute function public._plan_features_guard();

-- Core features are always on, for every facility, whatever the plan or billing state (returns and history must never be switched off).
create or replace function public._facility_has_feature(p_facility uuid, p_feature text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  p public.plans;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  if v_org is null then return false; end if;
  if exists (select 1 from public.features where key = p_feature and core) then return true; end if;
  p := public._facility_plan(p_facility);
  if p.key = 'pilot' then return true; end if;
  if not exists (select 1 from public.features where key = p_feature and release_status = 'enabled') then return false; end if;
  if public._billing_block_reason(v_org) is not null then return false; end if;
  return exists (select 1 from public.plan_features where plan_key = p.key and feature_key = p_feature)
      or exists (select 1 from public.entitlement_grants g where g.facility_id = p_facility and g.kind = 'feature'
                 and g.feature_key = p_feature and g.revoked_at is null and g.expires_at > now());
end;
$$;

-- ------------------------------------------------------------------ operator functions (platform owner, fresh authenticator code for changes)
create function public.platform_features_overview() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'key', f.key, 'name', f.name, 'description', f.description, 'category', f.category, 'state', f.state, 'core', f.core, 'sort_order', f.sort_order,
      'requires', coalesce((select jsonb_agg(d.requires_key order by d.requires_key) from public.feature_dependencies d where d.feature_key = f.key), '[]'::jsonb),
      'needed_by', coalesce((select jsonb_agg(d.feature_key order by d.feature_key) from public.feature_dependencies d where d.requires_key = f.key), '[]'::jsonb),
      'plans', coalesce((select jsonb_agg(pf.plan_key order by pf.plan_key) from public.plan_features pf where pf.feature_key = f.key), '[]'::jsonb),
      'grants', (select count(*) from public.entitlement_grants g where g.kind = 'feature' and g.feature_key = f.key and g.revoked_at is null and g.expires_at > now())
    ) order by f.sort_order, f.key) from public.features f), '[]'::jsonb);
end;
$$;

create function public.platform_feature_set_state(p_feature text, p_state text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); f public.features;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_state is null or p_state not in ('development', 'internal_testing', 'pilot', 'available', 'deprecated', 'disabled') then raise exception 'Unknown feature state'; end if;
  select * into f from public.features where key = p_feature for update;
  if f.key is null then raise exception 'Unknown feature'; end if;
  if f.state = p_state then raise exception 'That feature is already %', replace(p_state, '_', ' '); end if;
  if f.core and p_state not in ('available', 'deprecated') then raise exception '% is a core feature and cannot be switched off or hidden.', f.name; end if;
  -- Becoming available needs everything it depends on to be available first.
  if p_state = 'available' and exists (select 1 from public.feature_dependencies d join public.features r on r.key = d.requires_key where d.feature_key = p_feature and r.state <> 'available') then
    raise exception '% needs another feature that is not available yet.', f.name;
  end if;
  -- Leaving "available" for a stage that hides it (not the kill switch, not deprecation) is refused while a public plan includes it,
  -- or while an available feature needs it.
  if p_state in ('development', 'internal_testing', 'pilot') then
    if exists (select 1 from public.plan_features pf join public.plans p on p.key = pf.plan_key where pf.feature_key = p_feature and p.is_public) then
      raise exception '% is on a public plan. Take it off the plan first.', f.name; end if;
    if exists (select 1 from public.feature_dependencies d join public.features x on x.key = d.feature_key where d.requires_key = p_feature and x.state = 'available') then
      raise exception 'An available feature needs %. Change that one first.', f.name; end if;
  end if;
  update public.features set state = p_state where key = p_feature;
  insert into public.feature_events (feature_key, from_state, to_state, reason, actor_user_id) values (p_feature, f.state, p_state, v_reason, v_op);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'feature_state_changed', left(p_feature || ': ' || f.state || ' to ' || p_state || ': ' || v_reason, 200));
end;
$$;

create function public.platform_feature_edit(p_feature text, p_name text, p_description text, p_category text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid());
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 60 then raise exception 'Give the feature a name (2 to 60 characters)'; end if;
  if char_length(btrim(coalesce(p_description, ''))) not between 5 and 200 then raise exception 'Describe the feature (5 to 200 characters)'; end if;
  if char_length(btrim(coalesce(p_category, ''))) not between 2 and 40 then raise exception 'Give a category (2 to 40 characters)'; end if;
  update public.features set name = btrim(p_name), description = btrim(p_description), category = btrim(p_category) where key = p_feature;
  if not found then raise exception 'Unknown feature'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'feature_edited', left(p_feature || ': ' || btrim(p_name), 200));
end;
$$;

-- Replace the list of features a feature depends on. No loops; and a plan that has the feature must already have what it needs.
create function public.platform_feature_set_dependencies(p_feature text, p_requires text[], p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); v_key text; v_looped boolean;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if not exists (select 1 from public.features where key = p_feature) then raise exception 'Unknown feature'; end if;
  p_requires := coalesce(p_requires, '{}');
  if cardinality(p_requires) > 10 then raise exception 'A feature can depend on at most 10 others'; end if;
  foreach v_key in array p_requires loop
    if v_key = p_feature then raise exception 'A feature cannot depend on itself'; end if;
    if not exists (select 1 from public.features where key = v_key) then raise exception 'Unknown feature in the dependencies'; end if;
  end loop;
  -- a loop exists if the feature can be reached from any of its new requirements
  with recursive reach(rk) as (
    select unnest(p_requires)
    union select d.requires_key from public.feature_dependencies d join reach r on r.rk = d.feature_key where d.feature_key <> p_feature)
  select exists (select 1 from reach where rk = p_feature) into v_looped;
  if v_looped then raise exception 'Those dependencies would loop back on each other'; end if;
  if exists (select 1 from public.plan_features pf, unnest(p_requires) as need(req) where pf.feature_key = p_feature
              and not exists (select 1 from public.plan_features x where x.plan_key = pf.plan_key and x.feature_key = need.req)) then
    raise exception 'A plan that has this feature would be missing what it now needs. Add that to the plan first.';
  end if;
  delete from public.feature_dependencies where feature_key = p_feature;
  insert into public.feature_dependencies (feature_key, requires_key) select p_feature, unnest(p_requires);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'feature_dependencies_set', left(p_feature || ' needs ' || coalesce(array_to_string(p_requires, ', '), 'nothing') || ': ' || v_reason, 200));
end;
$$;

-- The public catalogue now also carries each feature's category. Existing keys are unchanged.
create or replace function public.get_plan_catalogue() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'trial_days', (select int_value from public.commercial_settings where key = 'trial_days'),
    'grace_days', public._billing_grace_days(),
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'key', p.key, 'name', p.name, 'version', p.version, 'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
        'setup_fee_cents', coalesce((select v.setup_fee_cents from public.plan_versions v where v.plan_key = p.key and v.status = 'published'), 0),
        'tax_treatment', p.tax_treatment, 'active_assets_per_facility', p.max_assets, 'staff', 'unlimited',
        'features', (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'release_status', f.release_status, 'category', f.category) order by f.sort_order), '[]'::jsonb)
                     from public.plan_features pf join public.features f on f.key = pf.feature_key where pf.plan_key = p.key))
        order by p.sort_order) from public.plans p where p.is_public), '[]'::jsonb));
$$;

revoke all on function
  public._features_sync_release_status(), public._append_only_ledger(), public._plan_features_guard(),
  public.platform_features_overview(), public.platform_feature_set_state(text, text, text), public.platform_feature_edit(text, text, text, text),
  public.platform_feature_set_dependencies(text, text[], text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.platform_features_overview(), public.platform_feature_set_state(text, text, text), public.platform_feature_edit(text, text, text, text),
  public.platform_feature_set_dependencies(text, text[], text)
  to authenticated;
