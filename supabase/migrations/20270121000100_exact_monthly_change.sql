-- Plan change amounts, made to add up exactly (owner request, 1 Jan 2027: "I do not want a single mistake in the mathematics").
-- Before this, a yearly price was divided by 12 and rounded to the cent per facility, and only then subtracted and multiplied by the number
-- of facilities, so the rounding error was multiplied too. Example, Essential $29 a month to Standard $490 a year for 3 facilities:
-- (4083 - 2900) * 3 = 3549 cents, but the customer really goes from $87.00 a month to $1,470 a year = $122.50 a month, a change of 3550.
-- Now: each side's monthly total for all facilities is worked out exactly and rounded once to the cent, and the change is the difference of
-- those two totals. So "was $87.00 a month, now $122.50 a month, change +$35.50" always adds up on screen, and an upgrade and the matching
-- downgrade are always the same amount with opposite signs. The operator's recurring revenue total is the sum of the same monthly totals.
-- Same function bodies as 20270101000200 (plan change trigger and preview) and 20270101000500 (revenue overview) except for those sums.
-- Records already in plan_changes are not touched (the table is append-only); every existing staging record already adds up this way.

-- A customer's monthly amount in whole cents: the price for its billing period (yearly prices divided by 12) times the facilities billed,
-- worked out exactly and rounded once (half a cent rounds up). A missing price counts as 0, as before.
create function public._monthly_total_cents(p_cents integer, p_interval text, p_qty integer) returns integer
language sql immutable set search_path = pg_temp
as $$ select round(coalesce(p_cents, 0)::numeric * greatest(coalesce(p_qty, 1), 1) / case when p_interval = 'annual' then 12 else 1 end)::integer $$;

-- How much the monthly income from one customer changes: new monthly total minus old monthly total, both as above.
create function public._monthly_change_cents(p_old_cents integer, p_old_interval text, p_new_cents integer, p_new_interval text, p_qty integer) returns integer
language sql immutable set search_path = public, pg_temp
as $$ select public._monthly_total_cents(p_new_cents, p_new_interval, p_qty) - public._monthly_total_cents(p_old_cents, p_old_interval, p_qty) $$;
revoke all on function public._monthly_total_cents(integer, text, integer), public._monthly_change_cents(integer, text, integer, text, integer) from public, anon, authenticated, service_role;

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
            public._monthly_change_cents(public._plan_price_v(old.plan_key, coalesce(old.interval, 'monthly'), old.plan_version), coalesce(old.interval, 'monthly'),
                                         public._plan_price(new.plan_key, coalesce(new.interval, 'monthly')), coalesce(new.interval, 'monthly'), v_qty),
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
    'monthly_change_cents', public._monthly_change_cents(public._plan_price_v(v_old.key, coalesce(b.interval, 'monthly'), b.plan_version), coalesce(b.interval, 'monthly'),
                                                         public._plan_price(v_new.key, p_interval), p_interval, v_qty),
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

-- The platform owner's view. p_livemode picks test or live money (never mixed). Amounts include GST.
create or replace function public.platform_revenue_overview(p_livemode boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid());
  v_month timestamptz := date_trunc('month', now() at time zone 'Australia/Sydney') at time zone 'Australia/Sydney';
  v_result jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'revenue_viewed', case when p_livemode then 'live' else 'test' end);
  select jsonb_build_object(
    'livemode', p_livemode,
    'month_starts', v_month,
    'month_collected_cents', coalesce(sum(amount_cents) filter (where kind = 'payment' and occurred_at >= v_month), 0),
    'month_refunded_cents',  coalesce(sum(amount_cents) filter (where kind = 'refund'  and occurred_at >= v_month), 0),
    'month_failed_count',    count(*) filter (where kind = 'failed' and occurred_at >= v_month),
    'last30_collected_cents', coalesce(sum(amount_cents) filter (where kind = 'payment' and occurred_at >= now() - interval '30 days'), 0),
    'last30_refunded_cents',  coalesce(sum(amount_cents) filter (where kind = 'refund'  and occurred_at >= now() - interval '30 days'), 0),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', r.occurred_at, 'kind', r.kind, 'amount_cents', r.amount_cents, 'org_name', o.name) order by r.occurred_at desc, r.id desc)
                          from (select * from public.billing_payments x where x.livemode = p_livemode order by x.occurred_at desc, x.id desc limit 25) r
                          left join public.organizations o on o.id = r.org_id), '[]'::jsonb))
    into v_result
    from public.billing_payments where livemode = p_livemode;
  -- Recurring revenue now, before GST: each paying customer's monthly price at their own price version, times their facilities.
  v_result := v_result || (select jsonb_build_object(
      'paying_customers', count(*),
      'mrr_cents', coalesce(sum(public._monthly_total_cents(public._plan_price_v(b.plan_key, b.interval, coalesce(b.plan_version, 1)), b.interval,
                                 (select count(*) from public.facilities f where f.org_id = b.org_id and f.archived_at is null)::integer)), 0))
      from public.org_billing b where b.status in ('active', 'past_due') and b.stripe_subscription_id is not null and b.plan_key <> 'pilot');
  return v_result;
end;
$$;
