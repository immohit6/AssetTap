-- Stage 1 (pricing and billing), part 1b: a customer who started on an older price version is shown, and recorded, at the price they
-- actually pay. Before this, the plan-change preview and history priced the CURRENT plan from the plans table, which moves when the owner
-- publishes a new version (D-054 known gap). Only the "from" side is affected: the "to" side is the plan's current published price.
-- Same function bodies as 20261231001500 except where the old side now asks for the version the subscription is on.

-- A subscription with no recorded version started on an original (settings-priced) plan, which is version 1; every subscription made
-- from a price created in the portal is stamped by the webhook.
create function public._plan_price_v(p_plan text, p_interval text, p_version integer) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when p_interval = 'annual' then coalesce(v.annual_cents, pl.annual_cents) else coalesce(v.monthly_cents, pl.monthly_cents) end
  from public.plans pl left join public.plan_versions v on v.plan_key = pl.key and v.version = coalesce(p_version, 1)
  where pl.key = p_plan
$$;
create function public._monthly_cents_v(p_plan text, p_interval text, p_version integer) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select case when p_interval = 'annual' then round(public._plan_price_v(p_plan, p_interval, p_version) / 12.0)::integer else public._plan_price_v(p_plan, p_interval, p_version) end $$;
revoke all on function public._plan_price_v(text, text, integer), public._monthly_cents_v(text, text, integer) from public, anon, authenticated, service_role;

create or replace function public._org_billing_plan_changed() returns trigger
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
            coalesce(public._plan_price_v(old.plan_key, coalesce(old.interval, 'monthly'), old.plan_version), 0), coalesce(public._plan_price(new.plan_key, coalesce(new.interval, 'monthly')), 0), v_qty,
            (coalesce(public._monthly_cents(new.plan_key, coalesce(new.interval, 'monthly')), 0) - coalesce(public._monthly_cents_v(old.plan_key, coalesce(old.interval, 'monthly'), old.plan_version), 0)) * v_qty,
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

create or replace function public.plan_change_preview(p_org uuid, p_plan text, p_interval text) returns jsonb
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
                                  'price_cents', public._plan_price_v(v_old.key, coalesce(b.interval, 'monthly'), b.plan_version), 'max_assets', v_old.max_assets),
    'new', jsonb_build_object('plan', v_new.key, 'name', v_new.name, 'interval', p_interval, 'price_cents', public._plan_price(v_new.key, p_interval),
                              'max_assets', v_new.max_assets),
    'direction', case when v_new.sort_order > v_old.sort_order then 'upgrade' when v_new.sort_order < v_old.sort_order then 'downgrade' else 'change' end,
    'quantity', v_qty,
    'monthly_change_cents', (public._monthly_cents(v_new.key, p_interval) - coalesce(public._monthly_cents_v(v_old.key, coalesce(b.interval, 'monthly'), b.plan_version), 0)) * v_qty,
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
