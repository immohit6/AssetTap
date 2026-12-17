-- Plan on/off switch (owner request, 13 Dec 2026): each of the three public plans can be switched off and on again, so a plan can be taken
-- off the website without deleting or archiving anything. Additive and forward-only. Every plan is ON by default, so nothing changes until
-- the owner switches one off.
--
-- Switched OFF means: not listed on the website or in the app's plan lists, not offered as "the next plan up" in upgrade prompts, and (in the
-- server code) not available for new sign-ups, checkouts or plan changes. It does NOT touch customers already on that plan: they keep it,
-- keep their price and features, and keep being billed. At least one plan must stay on, so the website never ends up with no plans.

alter table public.plans add column on_sale boolean not null default true;

create function public._plan_on_sale(p_key text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select p.is_public and p.archived_at is null and p.on_sale from public.plans p where p.key = p_key), false) $$;
revoke all on function public._plan_on_sale(text) from public, anon, authenticated, service_role;
grant execute on function public._plan_on_sale(text) to service_role;

-- The public catalogue: same as before, plus "on sale".
create or replace function public.get_plan_catalogue() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'trial_days', (select int_value from public.commercial_settings where key = 'trial_days'),
    'grace_days', public._billing_grace_days(),
    'plans', coalesce((select jsonb_agg(public._plan_catalogue_entry(p.key) order by p.sort_order, p.key)
      from public.plans p
     where p.is_public and p.archived_at is null and p.on_sale
       and exists (select 1 from public.plan_versions pv where pv.plan_key = p.key and pv.status = 'published')), '[]'::jsonb));
$$;
revoke all on function public.get_plan_catalogue() from public, anon, authenticated, service_role;
grant execute on function public.get_plan_catalogue() to authenticated, service_role;

-- The owner portal's preview says whether the plan is really shown.
create or replace function public.platform_plan_preview(p_plan text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p public.plans;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into p from public.plans where key = p_plan;
  if p.key is null then raise exception 'Unknown plan'; end if;
  return jsonb_build_object(
    'shown_publicly', p.is_public and p.archived_at is null and p.on_sale and exists (select 1 from public.plan_versions pv where pv.plan_key = p.key and pv.status = 'published'),
    'entry', public._plan_catalogue_entry(p.key));
end;
$$;
revoke all on function public.platform_plan_preview(text) from public, anon, authenticated, service_role;
grant execute on function public.platform_plan_preview(text) to authenticated;

-- Upgrade prompts never offer a switched-off plan as the next step up (bodies unchanged except for "and on_sale").
create or replace function public.upgrade_options(p_facility uuid) returns jsonb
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
    select * into nxt from public.plans where is_public and on_sale and sort_order > cur.sort_order order by sort_order limit 1;
    select coalesce(jsonb_agg(x.j order by x.so, x.k), '[]'::jsonb) into v_locked from (
      select ft.sort_order as so, ft.key as k, jsonb_build_object(
               'key', ft.key, 'name', ft.name, 'description', ft.description,
               'unlocked_by', jsonb_build_object('plan', up.key, 'name', up.name,
                                                 'monthly_cents', public._plan_price(up.key, 'monthly'), 'annual_cents', public._plan_price(up.key, 'annual'))) as j
        from public.features ft
        join lateral (select pl.* from public.plan_features pf join public.plans pl on pl.key = pf.plan_key
                       where pf.feature_key = ft.key and pl.is_public and pl.on_sale and pl.sort_order > cur.sort_order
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

create or replace function public.upgrade_request_create(p_facility uuid, p_feature text default null) returns jsonb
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
    if cur.key = 'pilot' or not exists (select 1 from public.plans where is_public and on_sale and sort_order > cur.sort_order) then
      return jsonb_build_object('status', 'not_needed');
    end if;
  else
    v_kind := 'feature';
    select name into v_name from public.features where key = p_feature and release_status = 'enabled';
    if v_name is null then raise exception 'Unknown feature'; end if;
    if cur.key = 'pilot'
       or exists (select 1 from public.plan_features c where c.plan_key = cur.key and c.feature_key = p_feature)
       or not exists (select 1 from public.plan_features pf join public.plans pl on pl.key = pf.plan_key
                       where pf.feature_key = p_feature and pl.is_public and pl.on_sale and pl.sort_order > cur.sort_order) then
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

revoke all on function public.upgrade_options(uuid), public.upgrade_request_create(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.upgrade_options(uuid), public.upgrade_request_create(uuid, text) to authenticated;

-- What the owner portal shows: each public plan, whether it is on, and how many organisations are on it.
create function public.platform_plan_visibility() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'key', p.key, 'name', p.name, 'on_sale', p.on_sale,
      'has_published_price', exists (select 1 from public.plan_versions pv where pv.plan_key = p.key and pv.status = 'published'),
      'organisations', (select count(distinct e.org_id) from public.facility_entitlements e where e.plan_key = p.key))
      order by p.sort_order, p.key)
    from public.plans p where p.is_public and p.archived_at is null), '[]'::jsonb);
end;
$$;

-- Switch one public plan on or off. Needs a fresh authenticator code and a reason, and is written to the owner audit log.
create function public.platform_plan_set_on_sale(p_plan text, p_on_sale boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := btrim(coalesce(p_reason, '')); p public.plans; v_left integer;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if p_on_sale is null then raise exception 'Choose on or off'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into p from public.plans where key = p_plan and is_public and archived_at is null for update;
  if p.key is null then raise exception 'Unknown plan'; end if;
  if p.on_sale = p_on_sale then return jsonb_build_object('plan', p.key, 'on_sale', p.on_sale, 'changed', false); end if;
  if not p_on_sale then
    -- Count what would still be on sale (locking the other plans so two switch-offs cannot both succeed).
    perform 1 from public.plans where is_public and archived_at is null for update;
    select count(*) into v_left from public.plans x
     where x.is_public and x.archived_at is null and x.on_sale and x.key <> p.key
       and exists (select 1 from public.plan_versions pv where pv.plan_key = x.key and pv.status = 'published');
    if v_left < 1 then raise exception 'At least one plan must stay on sale'; end if;
  end if;
  update public.plans set on_sale = p_on_sale where key = p.key;
  perform public._platform_log('plan_on_sale_set', p.key || ' ' || case when p_on_sale then 'switched ON' else 'switched OFF' end || ': ' || v_reason,
    case when p.on_sale then 'on' else 'off' end, case when p_on_sale then 'on' else 'off' end, null);
  return jsonb_build_object('plan', p.key, 'on_sale', p_on_sale, 'changed', true);
end;
$$;

revoke all on function public.platform_plan_visibility(), public.platform_plan_set_on_sale(text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.platform_plan_visibility(), public.platform_plan_set_on_sale(text, boolean, text) to authenticated;
