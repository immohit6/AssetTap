-- Test report fault 1 (30 Dec 2026): prices are per facility, but a facility added (or archived) after payment never changed the Stripe
-- subscription's quantity, so a customer with two facilities paid for one. This tells the server what the quantity should be; the server then
-- changes the subscription in Stripe (lib/billing/facility-quantity.ts). Owner decision required before merging: it changes what customers pay.
create function public.billing_quantity_target(p_org uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when b.org_id is null or b.stripe_subscription_id is null or b.status not in ('active', 'past_due') or b.suspended_at is not null then null
    else jsonb_build_object('subscription', b.stripe_subscription_id, 'plan_key', b.plan_key, 'interval', b.interval,
      'quantity', greatest(1, (select count(*) from public.facilities f where f.org_id = p_org and f.archived_at is null))) end
  from (select 1) one left join public.org_billing b on b.org_id = p_org;
$$;
revoke all on function public.billing_quantity_target(uuid) from public, anon, authenticated;
grant execute on function public.billing_quantity_target(uuid) to service_role;

-- The organisations the daily job checks, so a missed update (Stripe down when the facility was added) is caught within a day.
create function public.billing_quantity_orgs() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select org_id from public.org_billing where stripe_subscription_id is not null and status in ('active', 'past_due') and suspended_at is null order by org_id;
$$;
revoke all on function public.billing_quantity_orgs() from public, anon, authenticated;
grant execute on function public.billing_quantity_orgs() to service_role;
