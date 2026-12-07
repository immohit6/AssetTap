-- Stage 2 (plan and feature builder), part 2: the plan builder (D-060).
-- What the owner can do here: create a custom plan (or duplicate any plan), rename it, change its limits and prices, choose its features
-- (with the catalogue rules), archive it, reorder the public plans, and preview exactly what the public catalogue would show.
-- Prices and limits of the three PUBLIC plans keep going through plan versions (Stage 1: draft, Stripe prices, publish or schedule),
-- because customers are grandfathered on them. Custom plans are private: the owner gives them to a customer or facility, and they are
-- never sold from the website. Additive; nothing changes for any customer until the owner uses a function below.

alter table public.plans add column archived_at timestamptz;

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled', 'plan_version_migration', 'revenue_viewed',
                    'feature_state_changed', 'feature_edited', 'feature_dependencies_set',
                    'plan_created', 'plan_edited', 'plan_features_set', 'plan_archived', 'plans_reordered'));

-- An archived plan cannot be given to anyone new (existing assignments are untouched; archiving itself is refused while anyone is on the plan).
create function public._plan_not_archived() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.plan_key is not distinct from old.plan_key then return new; end if;
  if exists (select 1 from public.plans where key = new.plan_key and archived_at is not null) then
    raise exception 'That plan is archived and cannot be given to anyone.';
  end if;
  return new;
end;
$$;
create trigger facility_entitlements_not_archived before insert or update of plan_key on public.facility_entitlements for each row execute function public._plan_not_archived();
create trigger org_billing_not_archived before insert or update of plan_key on public.org_billing for each row execute function public._plan_not_archived();

-- Is anyone on this plan? (a paying or set-up organisation, or any facility assigned to it)
create function public._plan_in_use(p_plan text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.org_billing b where b.plan_key = p_plan and b.status not in ('none', 'cancelled'))
      or exists (select 1 from public.facility_entitlements e where e.plan_key = p_plan)
$$;

-- ------------------------------------------------------------------ overview and preview
create function public.platform_plans_overview() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'key', p.key, 'name', p.name, 'is_public', p.is_public, 'archived', p.archived_at is not null, 'custom', p.key like 'custom\_%' escape '\',
      'sort_order', p.sort_order, 'version', p.version, 'per_facility', p.per_facility,
      'max_facilities', p.max_facilities, 'max_assets', p.max_assets, 'max_staff', p.max_staff, 'max_kiosks', p.max_kiosks,
      'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
      'features', coalesce((select jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'state', f.state, 'core', f.core) order by f.sort_order)
                              from public.plan_features pf join public.features f on f.key = pf.feature_key where pf.plan_key = p.key), '[]'::jsonb),
      'organisations', (select count(*) from public.org_billing b where b.plan_key = p.key and b.status not in ('none', 'cancelled')),
      'facilities', (select count(*) from public.facility_entitlements e where e.plan_key = p.key)
    ) order by p.is_public desc, p.sort_order, p.key) from public.plans p), '[]'::jsonb);
end;
$$;

-- Exactly what the public catalogue entry for this plan looks like (or would look like if it were public). Changes nothing.
create function public.platform_plan_preview(p_plan text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p public.plans;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into p from public.plans where key = p_plan;
  if p.key is null then raise exception 'Unknown plan'; end if;
  return jsonb_build_object(
    'shown_publicly', p.is_public and p.archived_at is null,
    'entry', jsonb_build_object(
      'key', p.key, 'name', p.name, 'version', p.version, 'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
      'setup_fee_cents', coalesce((select v.setup_fee_cents from public.plan_versions v where v.plan_key = p.key and v.status = 'published'), 0),
      'tax_treatment', p.tax_treatment, 'active_assets_per_facility', p.max_assets, 'staff', 'unlimited',
      'features', (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'release_status', f.release_status, 'category', f.category) order by f.sort_order), '[]'::jsonb)
                   from public.plan_features pf join public.features f on f.key = pf.feature_key where pf.plan_key = p.key)));
end;
$$;

-- ------------------------------------------------------------------ create / duplicate
-- A new private plan with a key made from its name (always starting "custom_"). Everything is copied from the plan it is based on:
-- limits, prices and the features that can be given to a non-public plan.
create function public.platform_plan_create(p_name text, p_copy_from text, p_reason text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid()); v_name text := btrim(coalesce(p_name, '')); v_reason text := btrim(coalesce(p_reason, ''));
  src public.plans; v_base text; v_key text; v_n integer := 1;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_name) not between 3 and 40 then raise exception 'Give the plan a name (3 to 40 characters)'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into src from public.plans where key = p_copy_from;
  if src.key is null then raise exception 'Unknown plan to copy from'; end if;
  v_base := trim(both '_' from regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'));
  if v_base = '' then raise exception 'The plan name needs some letters or numbers'; end if;
  v_base := left('custom_' || v_base, 27);
  v_key := v_base;
  while exists (select 1 from public.plans where key = v_key) loop
    v_n := v_n + 1;
    if v_n > 99 then raise exception 'Too many plans with a similar name. Choose a different name.'; end if;
    v_key := v_base || '_' || v_n;
  end loop;
  insert into public.plans (key, name, max_facilities, max_assets, max_staff, max_kiosks, monthly_cents, annual_cents, tax_treatment, sort_order, is_public, per_facility, version)
    values (v_key, v_name, src.max_facilities, src.max_assets, src.max_staff, src.max_kiosks, src.monthly_cents, src.annual_cents, src.tax_treatment,
            (select coalesce(max(sort_order), 0) + 1 from public.plans), false, src.per_facility, 1);
  insert into public.plan_features (plan_key, feature_key)
    select v_key, pf.feature_key from public.plan_features pf join public.features f on f.key = pf.feature_key
     where pf.plan_key = src.key and f.state in ('available', 'pilot');
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plan_created', left(v_key || ' from ' || src.key || ': ' || v_reason, 200));
  return v_key;
end;
$$;

-- ------------------------------------------------------------------ edit a custom plan (public plans change through plan versions)
create function public.platform_plan_update_custom(
  p_plan text, p_name text, p_max_facilities integer, p_max_assets integer, p_max_staff integer, p_max_kiosks integer, p_monthly integer, p_annual integer, p_reason text
) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_name text := btrim(coalesce(p_name, '')); v_reason text := btrim(coalesce(p_reason, '')); p public.plans;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into p from public.plans where key = p_plan for update;
  if p.key is null or p.key not like 'custom\_%' escape '\' then raise exception 'Only a custom plan can be edited here. Public plans change through plan versions.'; end if;
  if p.archived_at is not null then raise exception 'That plan is archived. Restore it first.'; end if;
  if char_length(v_name) not between 3 and 40 then raise exception 'Give the plan a name (3 to 40 characters)'; end if;
  if coalesce(p_max_facilities, 1) < 1 or coalesce(p_max_assets, 1) < 1 or coalesce(p_max_staff, 1) < 1 or coalesce(p_max_kiosks, 1) < 1
     or p_max_facilities > 100000 or p_max_assets > 100000 or p_max_staff > 100000 or p_max_kiosks > 100000 then
    raise exception 'A limit is 1 to 100000, or blank for unlimited'; end if;
  if p_monthly is null or p_annual is null or p_monthly not between 0 and 10000000 or p_annual not between 0 and 100000000 then raise exception 'Enter prices in whole cents, not negative'; end if;
  -- Lowering a limit while anyone is on the plan could cut a customer off, so it is refused (raising a limit, or removing it, is fine).
  if public._plan_in_use(p.key) and (
       (p_max_facilities is not null and (p.max_facilities is null or p_max_facilities < p.max_facilities))
    or (p_max_assets is not null and (p.max_assets is null or p_max_assets < p.max_assets))
    or (p_max_staff is not null and (p.max_staff is null or p_max_staff < p.max_staff))
    or (p_max_kiosks is not null and (p.max_kiosks is null or p_max_kiosks < p.max_kiosks))) then
    raise exception 'Customers are on this plan, so a limit cannot be lowered. Move them first, or make a new plan.';
  end if;
  update public.plans set name = v_name, max_facilities = p_max_facilities, max_assets = p_max_assets, max_staff = p_max_staff, max_kiosks = p_max_kiosks,
    monthly_cents = p_monthly, annual_cents = p_annual where key = p.key;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plan_edited', left(p.key || ': ' || v_reason, 200));
end;
$$;

-- ------------------------------------------------------------------ choose a plan's features
-- Replace the plan's feature list. Core features are always kept. What is added must pass the catalogue rules (the plan_features guard);
-- everything a feature needs must be on the plan; removing a feature while anyone is on the plan is refused (that would take it away).
create function public.platform_plan_set_features(p_plan text, p_features text[], p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); p public.plans;
  v_want text[]; v_have text[]; v_add text[]; v_remove text[]; v_missing text; k text;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into p from public.plans where key = p_plan for update;
  if p.key is null then raise exception 'Unknown plan'; end if;
  if p.key = 'pilot' then raise exception 'The pilot plan always has everything.'; end if;
  if p.archived_at is not null then raise exception 'That plan is archived. Restore it first.'; end if;
  foreach k in array coalesce(p_features, '{}') loop
    if not exists (select 1 from public.features where key = k) then raise exception 'Unknown feature in the list'; end if;
  end loop;
  v_want := array(select distinct x from unnest(coalesce(p_features, '{}')) x union select key from public.features where core);
  v_have := array(select feature_key from public.plan_features where plan_key = p.key);
  v_add := array(select unnest(v_want) except select unnest(v_have));
  v_remove := array(select unnest(v_have) except select unnest(v_want));
  -- everything a chosen feature needs must be chosen too
  select r.requires_key into v_missing from public.feature_dependencies r
   where r.feature_key = any (v_want) and not (r.requires_key = any (v_want)) limit 1;
  if v_missing is not null then
    raise exception 'A chosen feature needs % as well. Add it to the plan.', (select name from public.features where key = v_missing);
  end if;
  if cardinality(v_remove) > 0 and public._plan_in_use(p.key) then
    raise exception 'Customers are on this plan, so a feature cannot be taken away. Move them first, or make a new plan.';
  end if;
  delete from public.plan_features where plan_key = p.key and feature_key = any (v_remove);
  foreach k in array v_add loop insert into public.plan_features (plan_key, feature_key) values (p.key, k); end loop;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values (v_op, 'plan_features_set', left(p.key || ' +' || cardinality(v_add) || ' -' || cardinality(v_remove) || ': ' || v_reason, 200));
  return jsonb_build_object('added', to_jsonb(v_add), 'removed', to_jsonb(v_remove));
end;
$$;

-- ------------------------------------------------------------------ archive and restore (custom plans), reorder (public plans)
create function public.platform_plan_archive(p_plan text, p_archived boolean, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); p public.plans;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into p from public.plans where key = p_plan for update;
  if p.key is null or p.key not like 'custom\_%' escape '\' then raise exception 'Only a custom plan can be archived here.'; end if;
  if p_archived is null then raise exception 'Say whether to archive or restore'; end if;
  if p_archived and p.archived_at is not null then raise exception 'That plan is already archived'; end if;
  if not p_archived and p.archived_at is null then raise exception 'That plan is not archived'; end if;
  if p_archived and public._plan_in_use(p.key) then raise exception 'Customers are on this plan. Move them first, then archive it.'; end if;
  update public.plans set archived_at = case when p_archived then now() end where key = p.key;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plan_archived', left(p.key || case when p_archived then ' archived: ' else ' restored: ' end || v_reason, 200));
end;
$$;

-- The order of the public plans (cheapest first is the usual choice). It is also how an upgrade is told from a downgrade.
create function public.platform_plan_reorder(p_order text[], p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_order is null or cardinality(p_order) = 0
     or cardinality(p_order) <> (select count(distinct x) from unnest(p_order) x)
     or array(select key from public.plans where is_public order by key) <> array(select x from unnest(p_order) x order by x) then
    raise exception 'List every public plan exactly once';
  end if;
  update public.plans p set sort_order = o.n from (select t.x, t.n from unnest(p_order) with ordinality as t(x, n)) o where p.key = o.x;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plans_reordered', left(array_to_string(p_order, ', ') || ': ' || v_reason, 200));
end;
$$;

revoke all on function
  public._plan_not_archived(), public._plan_in_use(text), public.platform_plans_overview(), public.platform_plan_preview(text),
  public.platform_plan_create(text, text, text), public.platform_plan_update_custom(text, text, integer, integer, integer, integer, integer, integer, text),
  public.platform_plan_set_features(text, text[], text), public.platform_plan_archive(text, boolean, text), public.platform_plan_reorder(text[], text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.platform_plans_overview(), public.platform_plan_preview(text), public.platform_plan_create(text, text, text),
  public.platform_plan_update_custom(text, text, integer, integer, integer, integer, integer, integer, text),
  public.platform_plan_set_features(text, text[], text), public.platform_plan_archive(text, boolean, text), public.platform_plan_reorder(text[], text)
  to authenticated;
