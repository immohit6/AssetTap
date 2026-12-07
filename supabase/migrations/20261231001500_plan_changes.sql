-- Plan upgrades and downgrades (new features brief, features 5 and 6).
--  * An item above its facility's plan allowance is PAUSED (assets.plan_disabled_at), never deleted. Its label keeps working
--    for returns; collecting it is refused with a plain message. Paused items do not count towards the allowance.
--  * When a facility's plan changes, the allowance is enforced at once: on a downgrade the items the manager chose stay
--    active (or, without a choice, items that are out first, then the longest-registered); on an upgrade paused items are
--    reactivated with the same labels.
--  * Every change of a paying organisation's plan is recorded (append-only plan_changes) with prices, the revenue change,
--    the effective date, the affected items, who asked and why; and one e-mail per change is queued for the AssetTap owner(s).
--  * An in-app change is recorded as a request first (plan_change_requests), so the manager's choice and reason are kept even
--    if the payment provider's confirmation arrives before the app finishes.
-- Additive only. Prices come from the existing plans table; nothing here invents a price.

alter table public.assets add column plan_disabled_at timestamptz;
create index assets_plan_disabled on public.assets (facility_id) where plan_disabled_at is not null;

-- ------------------------------------------------------------------ limits: paused items do not count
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
  select count(*) into v_count from public.assets where facility_id = p_facility and status <> 'retired' and plan_disabled_at is null;
  if v_count >= v_limit then
    raise exception 'Your % plan allows up to % active items at this facility. Upgrade the plan to add more.', p.name, v_limit
      using errcode = 'P0001', hint = 'upgrade_required',
        detail = jsonb_build_object('code', 'RESOURCE_LIMIT_REACHED', 'resource', 'assets', 'current', v_count, 'allowed', v_limit, 'plan', p.key,
          'upgrade_to', (select coalesce(jsonb_agg(x.key order by x.sort_order), '[]'::jsonb) from public.plans x
                         where x.is_public and x.sort_order > p.sort_order and (x.max_assets is null or x.max_assets > v_limit)))::text;
  end if;
end;
$$;

-- Reactivating a paused item is growth, like adding one (except while the plan change itself is being enforced).
create function public._assets_plan_reactivate_check() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if old.plan_disabled_at is not null and new.plan_disabled_at is null and new.status <> 'retired'
     and coalesce(current_setting('assettap.plan_enforcing', true), '') <> 'on' then
    perform public._billing_check_asset(new.org_id, new.facility_id);
  end if;
  return new;
end;
$$;
revoke all on function public._assets_plan_reactivate_check() from public, anon, authenticated, service_role;
create trigger assets_plan_reactivate before update of plan_disabled_at on public.assets
  for each row execute function public._assets_plan_reactivate_check();

-- ------------------------------------------------------------------ records
create table public.plan_change_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  plan_key text not null references public.plans(key),
  interval text not null check (interval in ('monthly', 'annual')),
  keep_assets uuid[] not null default '{}',
  reason text check (reason is null or char_length(reason) <= 500),
  requested_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour',
  consumed_at timestamptz
);
create index plan_change_requests_org on public.plan_change_requests (org_id, created_at desc);
create index plan_change_requests_plan on public.plan_change_requests (plan_key);
alter table public.plan_change_requests enable row level security;
revoke all on public.plan_change_requests from public, anon, authenticated, service_role;

create table public.plan_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  old_plan text not null,
  new_plan text not null,
  old_interval text,
  new_interval text,
  direction text not null check (direction in ('upgrade', 'downgrade', 'change')),
  old_price_cents integer not null,           -- per facility, for the billing interval
  new_price_cents integer not null,
  quantity integer not null,                  -- facilities billed
  monthly_revenue_change_cents integer not null,
  effective_at timestamptz not null default now(),
  source text not null check (source in ('in_app', 'provider', 'operator')),
  requested_by uuid,
  requester_email text,
  reason text,
  affected jsonb not null default '{}'::jsonb, -- {facilities:[{id,name,limit,paused:[...],reactivated:[...],paused_but_out:[...]}]}
  created_at timestamptz not null default now()
);
create index plan_changes_org on public.plan_changes (org_id, created_at desc);
create index plan_changes_created on public.plan_changes (created_at desc);
alter table public.plan_changes enable row level security;
revoke all on public.plan_changes from public, anon, authenticated, service_role;

create function public._plan_changes_immutable() returns trigger
language plpgsql set search_path = pg_temp as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  raise exception 'plan_changes is append-only' using errcode = '42501';
end;
$$;
revoke all on function public._plan_changes_immutable() from public, anon, authenticated, service_role;
create trigger plan_changes_append_only before update or delete on public.plan_changes for each row execute function public._plan_changes_immutable();
create trigger plan_changes_no_truncate before truncate on public.plan_changes for each statement execute function public._plan_changes_immutable();

-- One e-mail per plan change to the AssetTap owner(s). The unique key is what prevents duplicates.
create table public.owner_notices (
  id uuid primary key default gen_random_uuid(),
  plan_change_id uuid not null references public.plan_changes(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'dead')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (plan_change_id, email)
);
create index owner_notices_pending on public.owner_notices (status, created_at) where status in ('pending', 'sending');
create index owner_notices_org on public.owner_notices (org_id);
alter table public.owner_notices enable row level security;
revoke all on public.owner_notices from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ enforcement
-- Make the facility's active items match its plan allowance. p_keep: items to keep active first (the manager's choice).
-- p_strict: keep exactly p_keep (a manager's later re-selection), instead of filling the allowance automatically.
create function public._plan_enforce_facility(p_facility uuid, p_keep uuid[] default '{}', p_strict boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_limit integer := public._facility_asset_limit(p_facility);
  v_fac public.facilities;
  v_paused jsonb := '[]'::jsonb;
  v_back jsonb := '[]'::jsonb;
  v_out jsonb := '[]'::jsonb;
  r record;
begin
  select * into v_fac from public.facilities where id = p_facility;
  perform set_config('assettap.plan_enforcing', 'on', true);
  for r in
    select a.id, a.name, a.short_code, a.status, a.plan_disabled_at,
           case when v_limit is null then true
                when p_strict then a.id = any(coalesce(p_keep, '{}'))
                else row_number() over (order by (a.id = any(coalesce(p_keep, '{}'))) desc, (a.status = 'checked_out') desc,
                                                 (a.plan_disabled_at is null) desc, a.created_at, a.id) <= v_limit end as keep
      from public.assets a where a.facility_id = p_facility and a.status <> 'retired'
  loop
    if r.keep and r.plan_disabled_at is not null then
      update public.assets set plan_disabled_at = null where id = r.id;
      v_back := v_back || jsonb_build_object('id', r.id, 'name', r.name, 'short_code', r.short_code);
    elsif not r.keep and r.plan_disabled_at is null then
      update public.assets set plan_disabled_at = now() where id = r.id;
      v_paused := v_paused || jsonb_build_object('id', r.id, 'name', r.name, 'short_code', r.short_code);
      if r.status = 'checked_out' then v_out := v_out || jsonb_build_object('id', r.id, 'name', r.name, 'short_code', r.short_code); end if;
    end if;
  end loop;
  perform set_config('assettap.plan_enforcing', '', true);
  return jsonb_build_object('id', v_fac.id, 'name', v_fac.name, 'limit', v_limit, 'paused', v_paused, 'reactivated', v_back, 'paused_but_out', v_out);
end;
$$;
revoke all on function public._plan_enforce_facility(uuid, uuid[], boolean) from public, anon, authenticated, service_role;

-- Price of a plan for an interval, per facility (integer cents, from the plans table).
create function public._plan_price(p_plan text, p_interval text) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select case when p_interval = 'annual' then annual_cents else monthly_cents end from public.plans where key = p_plan $$;
revoke all on function public._plan_price(text, text) from public, anon, authenticated, service_role;

create function public._monthly_cents(p_plan text, p_interval text) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select case when p_interval = 'annual' then round(annual_cents / 12.0)::integer else monthly_cents end from public.plans where key = p_plan $$;
revoke all on function public._monthly_cents(text, text) from public, anon, authenticated, service_role;

-- Whenever an organisation's plan or interval changes: move its subscription-based facility plans along, enforce allowances,
-- and (for paying organisations) record the change and queue the owner e-mail.
create function public._org_billing_plan_changed() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  q public.plan_change_requests;
  f record;
  v_aff jsonb := '[]'::jsonb;
  v_qty integer;
  v_old public.plans;
  v_new public.plans;
  v_id uuid;
  v_source text;
  v_user uuid;
  v_email text;
begin
  if new.plan_key is not distinct from old.plan_key and new.interval is not distinct from old.interval then return new; end if;
  if new.plan_key <> 'pilot' then
    update public.facility_entitlements e set plan_key = new.plan_key, interval = new.interval, effective_from = now(), updated_at = now()
     where e.org_id = new.org_id and e.source <> 'operator' and (e.plan_key <> new.plan_key or e.interval is distinct from new.interval);
  end if;
  -- The manager's in-app request for exactly this change, if there is one waiting.
  select * into q from public.plan_change_requests r
   where r.org_id = new.org_id and r.plan_key = new.plan_key and r.interval = new.interval and r.consumed_at is null and r.expires_at > now()
   order by r.created_at desc limit 1 for update;
  if q.id is not null then update public.plan_change_requests set consumed_at = now() where id = q.id; end if;
  for f in select id from public.facilities where org_id = new.org_id and archived_at is null order by name loop
    v_aff := v_aff || public._plan_enforce_facility(f.id, coalesce(q.keep_assets, '{}'), false);
  end loop;
  -- Only a paying organisation's change is a commercial event (not a choice made before the first payment).
  if old.status not in ('active', 'past_due') or new.status not in ('active', 'past_due') then return new; end if;
  select * into v_old from public.plans where key = old.plan_key;
  select * into v_new from public.plans where key = new.plan_key;
  select count(*) into v_qty from public.facilities where org_id = new.org_id and archived_at is null;
  v_qty := greatest(v_qty, 1);
  v_source := case when q.id is not null then 'in_app' when coalesce(current_setting('assettap.plan_source', true), '') = 'operator' then 'operator' else 'provider' end;
  v_user := coalesce(q.requested_by, (select auth.uid()));
  select u.email::text into v_email from auth.users u where u.id = v_user;
  insert into public.plan_changes (org_id, old_plan, new_plan, old_interval, new_interval, direction, old_price_cents, new_price_cents, quantity,
                                   monthly_revenue_change_cents, source, requested_by, requester_email, reason, affected)
    values (new.org_id, old.plan_key, new.plan_key, old.interval, new.interval,
            case when v_new.sort_order > v_old.sort_order then 'upgrade' when v_new.sort_order < v_old.sort_order then 'downgrade' else 'change' end,
            coalesce(public._plan_price(old.plan_key, coalesce(old.interval, 'monthly')), 0), coalesce(public._plan_price(new.plan_key, coalesce(new.interval, 'monthly')), 0), v_qty,
            (coalesce(public._monthly_cents(new.plan_key, coalesce(new.interval, 'monthly')), 0) - coalesce(public._monthly_cents(old.plan_key, coalesce(old.interval, 'monthly')), 0)) * v_qty,
            v_source, v_user, v_email, q.reason, jsonb_build_object('facilities', v_aff))
    returning id into v_id;
  insert into public.owner_notices (plan_change_id, org_id, email)
    select v_id, new.org_id, u.email::text from public.platform_admins pa join auth.users u on u.id = pa.user_id
     where pa.role = 'owner' and u.email is not null
    on conflict (plan_change_id, email) do nothing;
  -- the audit log records signed-in people; a change applied by the server or the provider is in plan_changes itself
  if (select auth.uid()) is not null and exists (select 1 from public.memberships m where m.user_id = (select auth.uid()) and m.org_id = new.org_id) then
    perform public._audit(new.org_id, null, 'plan_changed', v_id, left(old.plan_key || ' to ' || new.plan_key || coalesce(' (' || new.interval || ')', ''), 300));
  end if;
  return new;
end;
$$;
revoke all on function public._org_billing_plan_changed() from public, anon, authenticated, service_role;
create trigger org_billing_plan_changed after update of plan_key, interval on public.org_billing
  for each row execute function public._org_billing_plan_changed();

-- A facility moved to another plan on its own (an operator's per-facility plan): enforce that facility too.
create function public._facility_entitlement_changed() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.plan_key is distinct from old.plan_key then
    perform public._plan_enforce_facility(new.facility_id, '{}', false);
  end if;
  return new;
end;
$$;
revoke all on function public._facility_entitlement_changed() from public, anon, authenticated, service_role;
create trigger facility_entitlements_enforce after insert or update of plan_key on public.facility_entitlements
  for each row execute function public._facility_entitlement_changed();

-- ------------------------------------------------------------------ manager functions
-- What would change: prices, allowances, features, and which items would be paused (with a suggested choice).
create function public.plan_change_preview(p_org uuid, p_plan text, p_interval text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  v_old public.plans;
  v_new public.plans;
  v_qty integer;
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  select * into v_new from public.plans where key = p_plan and is_public;
  if v_new.key is null then raise exception 'Unknown plan'; end if;
  if p_interval is null or p_interval not in ('monthly', 'annual') then raise exception 'Unknown billing interval'; end if;
  select * into b from public.org_billing where org_id = p_org;
  select * into v_old from public.plans where key = coalesce(b.plan_key, 'pilot');
  select greatest(count(*), 1) into v_qty from public.facilities where org_id = p_org and archived_at is null;
  return jsonb_build_object(
    'current', jsonb_build_object('plan', v_old.key, 'name', v_old.name, 'interval', b.interval, 'status', coalesce(b.status, 'none'),
                                  'price_cents', public._plan_price(v_old.key, coalesce(b.interval, 'monthly')), 'max_assets', v_old.max_assets),
    'new', jsonb_build_object('plan', v_new.key, 'name', v_new.name, 'interval', p_interval, 'price_cents', public._plan_price(v_new.key, p_interval),
                              'max_assets', v_new.max_assets),
    'direction', case when v_new.sort_order > v_old.sort_order then 'upgrade' when v_new.sort_order < v_old.sort_order then 'downgrade' else 'change' end,
    'quantity', v_qty,
    'monthly_change_cents', (public._monthly_cents(v_new.key, p_interval) - coalesce(public._monthly_cents(v_old.key, coalesce(b.interval, 'monthly')), 0)) * v_qty,
    'features_lost', coalesce((select jsonb_agg(ft.name order by ft.sort_order) from public.plan_features pf join public.features ft on ft.key = pf.feature_key
                                where pf.plan_key = v_old.key and ft.release_status = 'enabled'
                                  and not exists (select 1 from public.plan_features x where x.plan_key = v_new.key and x.feature_key = pf.feature_key)), '[]'::jsonb),
    'features_gained', coalesce((select jsonb_agg(ft.name order by ft.sort_order) from public.plan_features pf join public.features ft on ft.key = pf.feature_key
                                where pf.plan_key = v_new.key and ft.release_status = 'enabled'
                                  and not exists (select 1 from public.plan_features x where x.plan_key = v_old.key and x.feature_key = pf.feature_key)), '[]'::jsonb),
    'facilities', coalesce((select jsonb_agg(x.j order by x.name) from (
      select f.name, jsonb_build_object(
        'id', f.id, 'name', f.name,
        -- an operator-set facility plan does not follow the organisation's plan
        'limit', case when e.source = 'operator' then public._facility_asset_limit(f.id)
                      when v_new.max_assets is null then null
                      else v_new.max_assets + coalesce((select sum(g.amount) from public.entitlement_grants g where g.facility_id = f.id and g.kind = 'extra_assets'
                                                         and g.revoked_at is null and g.expires_at > now()), 0)::integer end,
        'active', (select count(*) from public.assets a where a.facility_id = f.id and a.status <> 'retired' and a.plan_disabled_at is null),
        'paused', (select count(*) from public.assets a where a.facility_id = f.id and a.status <> 'retired' and a.plan_disabled_at is not null),
        'assets', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'short_code', a.short_code, 'out', a.status = 'checked_out',
                                                               'paused', a.plan_disabled_at is not null) order by (a.status = 'checked_out') desc, (a.plan_disabled_at is null) desc, a.created_at, a.id)
                             from public.assets a where a.facility_id = f.id and a.status <> 'retired'), '[]'::jsonb)) as j
        from public.facilities f left join public.facility_entitlements e on e.facility_id = f.id
       where f.org_id = p_org and f.archived_at is null) x), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.plan_change_preview(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.plan_change_preview(uuid, text, text) to authenticated;

-- Step 1 of an in-app change: record what the manager chose (before the payment provider is asked).
create function public.plan_change_request(p_org uuid, p_plan text, p_interval text, p_keep uuid[], p_reason text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  v_new public.plans;
  v_id uuid;
  v_reason text := nullif(left(btrim(regexp_replace(coalesce(p_reason, ''), '[\u0000-\u001f\u007f]+', ' ', 'g')), 500), '');
  f record;
  v_limit integer;
  v_kept integer;
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  select * into b from public.org_billing where org_id = p_org;
  if b.org_id is null or b.status not in ('active', 'past_due') or b.stripe_subscription_id is null then
    raise exception 'Plan changes here are for organisations with an active subscription. Contact AssetTap support.';
  end if;
  select * into v_new from public.plans where key = p_plan and is_public;
  if v_new.key is null then raise exception 'Unknown plan'; end if;
  if p_interval is null or p_interval not in ('monthly', 'annual') then raise exception 'Unknown billing interval'; end if;
  if v_new.key = b.plan_key and p_interval = b.interval then raise exception 'That is already your plan'; end if;
  if exists (select 1 from unnest(coalesce(p_keep, '{}')) k where not exists (select 1 from public.assets a where a.id = k and a.org_id = p_org and a.status <> 'retired')) then
    raise exception 'Choose items from your own facilities';
  end if;
  if v_new.max_assets is not null then
    for f in select fa.id, fa.name from public.facilities fa where fa.org_id = p_org and fa.archived_at is null loop
      v_limit := v_new.max_assets;
      select count(*) into v_kept from public.assets a where a.facility_id = f.id and a.id = any(coalesce(p_keep, '{}'));
      if v_kept > v_limit then raise exception 'You chose % items to keep at %, but the % plan allows %', v_kept, f.name, v_new.name, v_limit; end if;
    end loop;
    if (select sort_order from public.plans where key = b.plan_key) > v_new.sort_order and v_reason is null then
      raise exception 'Please tell us why you are moving to a smaller plan';
    end if;
  end if;
  insert into public.plan_change_requests (org_id, plan_key, interval, keep_assets, reason, requested_by)
    values (p_org, v_new.key, p_interval, coalesce(p_keep, '{}'), v_reason, (select auth.uid())) returning id into v_id;
  perform public._audit(p_org, null, 'plan_change_requested', v_id, left(b.plan_key || ' to ' || v_new.key || ' (' || p_interval || ')', 300));
  return v_id;
end;
$$;
revoke all on function public.plan_change_request(uuid, text, text, uuid[], text) from public, anon, authenticated, service_role;
grant execute on function public.plan_change_request(uuid, text, text, uuid[], text) to authenticated;

-- What the server needs to update the subscription with the payment provider (service role only).
create function public.plan_change_request_info(p_request uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('org_id', r.org_id, 'plan', r.plan_key, 'interval', r.interval, 'subscription', b.stripe_subscription_id,
                            'quantity', greatest((select count(*) from public.facilities f where f.org_id = r.org_id and f.archived_at is null), 1),
                            'open', r.consumed_at is null and r.expires_at > now())
    from public.plan_change_requests r join public.org_billing b on b.org_id = r.org_id where r.id = p_request;
$$;
revoke all on function public.plan_change_request_info(uuid) from public, anon, authenticated, service_role;
grant execute on function public.plan_change_request_info(uuid) to service_role;

-- Step 2, once the payment provider accepted the change: apply it here at once (the provider's own confirmation, which
-- arrives later, then finds nothing left to change). Service role only, and only for an open request.
create function public.plan_change_apply(p_request uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.plan_change_requests;
  v_change uuid;
begin
  select * into r from public.plan_change_requests where id = p_request for update;
  if r.id is null then raise exception 'Unknown request'; end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:billing:' || r.org_id::text, 0));
  if r.consumed_at is null then
    if r.expires_at <= now() then raise exception 'This request has expired. Please start again.'; end if;
    update public.org_billing set plan_key = r.plan_key, interval = r.interval, updated_at = now() where org_id = r.org_id;
  end if;
  select c.id into v_change from public.plan_changes c where c.org_id = r.org_id and c.new_plan = r.plan_key and c.created_at >= r.created_at
   order by c.created_at desc limit 1;
  return jsonb_build_object('ok', true, 'plan_change_id', v_change);
end;
$$;
revoke all on function public.plan_change_apply(uuid) from public, anon, authenticated, service_role;
grant execute on function public.plan_change_apply(uuid) to service_role;

-- A manager changes which items stay active at a facility (within the allowance). Exactly the chosen items stay active.
create function public.assets_plan_selection(p_facility uuid, p_keep uuid[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_limit integer;
  v_res jsonb;
  v_n integer := coalesce(array_length(p_keep, 1), 0);
begin
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_assets');
  v_limit := public._facility_asset_limit(p_facility);
  if v_limit is null then raise exception 'This facility''s plan has no item limit, so nothing is paused'; end if;
  if v_n > v_limit then raise exception 'Your plan allows % active items here; you chose %', v_limit, v_n; end if;
  if exists (select 1 from unnest(coalesce(p_keep, '{}')) k where not exists (select 1 from public.assets a where a.id = k and a.facility_id = p_facility and a.status <> 'retired')) then
    raise exception 'Choose items from this facility';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:limits:' || v_fac.org_id::text, 0));
  v_res := public._plan_enforce_facility(p_facility, p_keep, true);
  perform public._audit(v_fac.org_id, v_fac.id, 'assets_plan_selection', v_fac.id,
    left(v_n || ' active of ' || v_limit || '; paused ' || jsonb_array_length(v_res->'paused') || ', reactivated ' || jsonb_array_length(v_res->'reactivated'), 300));
  return v_res;
end;
$$;
revoke all on function public.assets_plan_selection(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.assets_plan_selection(uuid, uuid[]) to authenticated;

-- Paused items at a facility, with who still holds any that are out (the return list).
create function public.paused_assets(p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'view');
  return jsonb_build_object(
    'limit', public._facility_asset_limit(p_facility),
    'active', (select count(*) from public.assets a where a.facility_id = p_facility and a.status <> 'retired' and a.plan_disabled_at is null),
    'assets', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'short_code', a.short_code, 'paused', a.plan_disabled_at is not null,
                                                           'paused_at', a.plan_disabled_at, 'out', a.status = 'checked_out', 'holder', s.display_name, 'due_at', c.due_at)
                                        order by (a.plan_disabled_at is not null) desc, a.name)
                        from public.assets a
                        left join public.custody c on c.asset_id = a.id and c.returned_at is null
                        left join public.staff s on s.id = c.staff_id
                       where a.facility_id = p_facility and a.status <> 'retired'), '[]'::jsonb));
end;
$$;
revoke all on function public.paused_assets(uuid) from public, anon, authenticated, service_role;
grant execute on function public.paused_assets(uuid) to authenticated;

-- The organisation's own plan change history (billing managers).
create function public.org_plan_changes(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'old_plan', op.name, 'new_plan', np.name, 'old_interval', c.old_interval, 'new_interval', c.new_interval,
                                                      'direction', c.direction, 'effective_at', c.effective_at, 'source', c.source, 'reason', c.reason,
                                                      'paused', (select coalesce(sum(jsonb_array_length(x->'paused')), 0) from jsonb_array_elements(c.affected->'facilities') x),
                                                      'reactivated', (select coalesce(sum(jsonb_array_length(x->'reactivated')), 0) from jsonb_array_elements(c.affected->'facilities') x))
                                   order by c.created_at desc)
                     from public.plan_changes c join public.plans op on op.key = c.old_plan join public.plans np on np.key = c.new_plan
                    where c.org_id = p_org), '[]'::jsonb);
end;
$$;
revoke all on function public.org_plan_changes(uuid) from public, anon, authenticated, service_role;
grant execute on function public.org_plan_changes(uuid) to authenticated;

-- AssetTap owners (revenue figures): every plan change across customers (newest first).
create function public.platform_plan_changes(p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(j order by created_at desc) from (
    select c.created_at, jsonb_build_object('id', c.id, 'org_id', c.org_id, 'org_name', o.name, 'old_plan', op.name, 'new_plan', np.name,
             'old_interval', c.old_interval, 'new_interval', c.new_interval, 'direction', c.direction,
             'old_price_cents', c.old_price_cents, 'new_price_cents', c.new_price_cents, 'quantity', c.quantity,
             'monthly_revenue_change_cents', c.monthly_revenue_change_cents, 'effective_at', c.effective_at, 'source', c.source,
             'requester_email', c.requester_email, 'reason', c.reason, 'affected', c.affected,
             'emailed', exists (select 1 from public.owner_notices n where n.plan_change_id = c.id and n.status = 'sent')) as j
      from public.plan_changes c join public.organizations o on o.id = c.org_id
      join public.plans op on op.key = c.old_plan join public.plans np on np.key = c.new_plan
     order by c.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) t), '[]'::jsonb);
end;
$$;
revoke all on function public.platform_plan_changes(integer) from public, anon, authenticated, service_role;
grant execute on function public.platform_plan_changes(integer) to authenticated;

-- ------------------------------------------------------------------ owner e-mail queue (service role)
create function public.claim_owner_notices(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  with picked as (
    select n.id from public.owner_notices n
     where (n.status = 'pending' or (n.status = 'sending' and n.created_at < now() - interval '10 minutes')) and n.attempts < 8
     order by n.created_at limit least(greatest(coalesce(p_limit, 20), 1), 100) for update skip locked),
  upd as (update public.owner_notices n set status = 'sending', attempts = n.attempts + 1 from picked where n.id = picked.id returning n.*)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'email', u.email, 'org_name', o.name, 'old_plan', op.name, 'new_plan', np.name,
           'old_interval', c.old_interval, 'new_interval', c.new_interval, 'direction', c.direction,
           'old_price_cents', c.old_price_cents, 'new_price_cents', c.new_price_cents, 'quantity', c.quantity,
           'monthly_revenue_change_cents', c.monthly_revenue_change_cents, 'effective_at', c.effective_at, 'source', c.source,
           'requester_email', c.requester_email, 'reason', c.reason, 'affected', c.affected)), '[]'::jsonb) into v
    from upd u join public.plan_changes c on c.id = u.plan_change_id join public.organizations o on o.id = c.org_id
    join public.plans op on op.key = c.old_plan join public.plans np on np.key = c.new_plan;
  return v;
end;
$$;
revoke all on function public.claim_owner_notices(integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_owner_notices(integer) to service_role;

create function public.finish_owner_notice(p_id uuid, p_sent boolean, p_error text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  update public.owner_notices set status = case when p_sent then 'sent' when attempts >= 8 then 'dead' else 'pending' end,
         sent_at = case when p_sent then now() end, last_error = case when p_sent then null else left(p_error, 200) end
   where id = p_id;
$$;
revoke all on function public.finish_owner_notice(uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.finish_owner_notice(uuid, boolean, text) to service_role;

-- ------------------------------------------------------------------ staff: a paused label refuses collection, never a return
create or replace function public.perform_asset_action(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text default null, p_kiosk_id uuid default null, p_asset_id uuid default null, p_note text default null, p_to_ref text default null,
  p_shift_choice text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_res jsonb;
  v_asset public.assets;
  v_due timestamptz;
  v_kiosk public.kiosks;
  v_staff public.staff;
  v_paused_msg constant text := 'This item is paused because your facility''s plan covers fewer items. It can still be returned. Ask a manager if you need it.';
begin
  if p_action = 'handover_confirm' then
    if p_kiosk_id is null or p_qr_token is not null then return public._fail('bad_request', 'Invalid request.'); end if;
    select * into v_kiosk from public.kiosks k where k.id = p_kiosk_id and k.revoked_at is null and k.token_hash is not null;
    if v_kiosk.id is null then return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.'); end if;
    v_res := public._perform_asset_action_shift('lookup', p_employee_ref, p_pin_hash, null, p_source_key, null, p_kiosk_id, null, null, null);
    if not coalesce((v_res->>'ok')::boolean, false) then return v_res; end if;
    select s.* into v_staff from public.staff s join public.people p on p.id = s.person_id
     where s.facility_id = v_kiosk.facility_id and s.active and lower(p.employee_ref) = lower(btrim(p_employee_ref)) limit 1;
    if v_staff.id is null then return public._fail('invalid_pin', 'That ID or PIN didn''t work.'); end if;
    if coalesce(p_shift_choice, '') not in ('outgoing', 'incoming') then return public._fail('bad_request', 'Choose whether you are finishing or starting.'); end if;
    begin
      return public._handover_confirm(v_kiosk.facility_id, p_shift_choice, v_staff.id, null, v_staff.display_name, p_note, now())
             || jsonb_build_object('staff_name', v_staff.display_name);
    exception when others then
      return public._fail('handover_unavailable', case when sqlstate = 'P0001' then sqlerrm else 'The handover couldn''t be recorded. Please try again.' end);
    end;
  end if;

  -- Collecting (or being handed) a paused item is refused before anything is recorded.
  if p_action in ('collect', 'accept_transfer') then
    select * into v_asset from public.assets a
     where (p_asset_id is not null and a.id = p_asset_id) or (p_qr_token is not null and a.qr_token = p_qr_token) limit 1;
    if v_asset.plan_disabled_at is not null then return public._fail('plan_paused', v_paused_msg); end if;
    v_asset := null;
  end if;

  if p_shift_choice is not null and char_length(p_shift_choice) > 60 then p_shift_choice := null; end if;
  perform set_config('assettap.shift_choice', coalesce(p_shift_choice, ''), true);
  v_res := public._perform_asset_action_shift(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
  perform set_config('assettap.shift_choice', '', true);
  if coalesce((v_res->>'ok')::boolean, false) and p_action in ('lookup', 'collect') then
    select * into v_asset from public.assets a
     where a.id = coalesce(p_asset_id, (v_res->'asset'->>'id')::uuid)
        or (p_qr_token is not null and (a.qr_token = p_qr_token or a.short_code = upper(btrim(p_qr_token)))) limit 1;
    if p_action = 'lookup' then
      if v_asset.id is not null and v_res->>'state' = 'available' and v_asset.plan_disabled_at is not null then
        -- a paused label: say so plainly (the person signed in fine; a paused item has nothing to collect)
        return public._fail('plan_paused', v_paused_msg);
      elsif v_asset.id is not null and v_res->>'state' = 'available' then
        v_res := v_res || jsonb_build_object('shift_options', public._shift_options(v_asset.facility_id, now()));
      elsif v_asset.id is null and p_kiosk_id is not null then
        -- the tablet list leaves out paused items
        v_res := jsonb_set(v_res, '{available}', coalesce((select jsonb_agg(x) from jsonb_array_elements(coalesce(v_res->'available', '[]'::jsonb)) x
                                                           where not exists (select 1 from public.assets a where a.id = (x->>'id')::uuid and a.plan_disabled_at is not null)), '[]'::jsonb));
        v_res := v_res || jsonb_build_object('shift_options', public._shift_options((select k.facility_id from public.kiosks k where k.id = p_kiosk_id), now()));
        v_res := v_res || jsonb_build_object('handover', (
          select jsonb_build_object('outgoing_shift', h.outgoing_shift, 'incoming_shift', h.incoming_shift, 'change_at', h.change_at,
                   'confirmed', coalesce((select jsonb_agg(k.side) from public.shift_handovers sh join public.handover_confirmations k on k.handover_id = sh.id
                                           where sh.facility_id = (select kk.facility_id from public.kiosks kk where kk.id = p_kiosk_id) and sh.change_at = h.change_at), '[]'::jsonb))
            from public._current_handover((select k.facility_id from public.kiosks k where k.id = p_kiosk_id), now()) h));
      end if;
    elsif v_asset.id is not null then
      select c.due_at into v_due from public.custody c where c.asset_id = v_asset.id and c.returned_at is null;
      v_res := v_res || jsonb_build_object('due_at', v_due);
    end if;
  end if;
  return v_res;
end;
$$;
revoke all on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text, text) to service_role;
