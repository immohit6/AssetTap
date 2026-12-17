-- Independent audit, billing findings 5, 6, 9 and 10.
--  * A per-customer lock that the app holds across an outside payment call, so two tabs (or a plan change racing a checkout) cannot both act.
--  * The subscription's price version is now stamped in the SAME transaction that applies the event, so it can never be left half done.
--  * An event that arrives at the same second as the one that ended the subscription can no longer bring it back to life.
--  * The stored outcome of an event can be read back, so a retried "second subscription" event can finish cancelling the extra subscription.
-- Additive and forward-only. The only replaced object is apply_billing_event (same name, two new optional arguments, same meaning for old callers).

-- ------------------------------------------------------------------ the lock
create table public.billing_locks (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  token uuid not null,
  until timestamptz not null
);
alter table public.billing_locks enable row level security;
revoke all on public.billing_locks from public, anon, authenticated, service_role;

-- Returns a token when the lock was taken (it expires on its own, so a crashed server never blocks a customer for long), or null when someone holds it.
create function public.billing_lock_acquire(p_org uuid, p_seconds integer default 90) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_token uuid := gen_random_uuid(); v_n integer;
begin
  if p_org is null or p_seconds is null or p_seconds not between 5 and 300 then raise exception 'Bad lock request'; end if;
  insert into public.billing_locks (org_id, token, until) values (p_org, v_token, now() + make_interval(secs => p_seconds))
    on conflict (org_id) do update set token = excluded.token, until = excluded.until where public.billing_locks.until < now();
  get diagnostics v_n = row_count;
  return case when v_n = 1 then v_token end;
end;
$$;

create function public.billing_lock_release(p_org uuid, p_token uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$ delete from public.billing_locks where org_id = p_org and token = p_token $$;

-- ------------------------------------------------------------------ outcome lookup
create function public.billing_event_outcome(p_event_id text) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select outcome from public.billing_events where provider_event_id = p_event_id $$;

-- The subscription AssetTap treats as current for a customer (so an extra one can be told apart and cancelled safely).
create function public.billing_current_subscription(p_org uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select stripe_subscription_id from public.org_billing where org_id = p_org $$;

-- ------------------------------------------------------------------ apply_billing_event, with in-transaction version stamping
drop function public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz);
create function public.apply_billing_event(
  p_event_id text, p_type text, p_org uuid, p_plan text, p_status text, p_interval text,
  p_customer text, p_subscription text, p_period_end timestamptz, p_event_created timestamptz,
  p_price_id text default null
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
  elsif b.org_id is not null and b.last_event_at is not null and p_event_created = b.last_event_at
        and b.status in ('cancelled', 'suspended') and p_status in ('active', 'past_due', 'trialing')
        and (p_subscription is null or b.stripe_subscription_id is null or p_subscription = b.stripe_subscription_id) then
    -- Stripe times events to the second. An "active" event stamped the same second as the cancellation is treated as the older one.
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
    -- Same transaction as the plan itself: the price version the customer is on is never left unrecorded.
    if p_price_id is not null then perform public.stamp_plan_version(p_org, p_price_id); end if;
    v_outcome := 'applied';
  end if;
  insert into public.billing_events (provider_event_id, org_id, type, outcome) values (p_event_id, p_org, left(p_type, 100), v_outcome);
  return v_outcome;
end;
$$;

grant execute on function public.billing_lock_acquire(uuid, integer), public.billing_lock_release(uuid, uuid), public.billing_event_outcome(text), public.billing_current_subscription(uuid),
  public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz, text) to service_role;
revoke execute on function public.billing_lock_acquire(uuid, integer), public.billing_lock_release(uuid, uuid), public.billing_event_outcome(text), public.billing_current_subscription(uuid),
  public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz, text) from public, anon, authenticated;
