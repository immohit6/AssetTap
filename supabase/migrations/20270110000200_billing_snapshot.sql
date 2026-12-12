-- Final programme Stage 3: billing health (additive, read-only). The owner's billing snapshot: one row per organisation with
-- what AssetTap believes about its subscription, so it can be compared with Stripe's own list. No card data exists here; Stripe
-- ids are shown only to the platform owner (they are needed to find the subscription in Stripe).
create function public.platform_billing_snapshot() returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(x order by x.name), '[]'::jsonb) into v from (
    select o.id as org_id, o.name, b.plan_key, b.status, b.interval, b.stripe_subscription_id, b.current_period_end,
           b.past_due_since, (b.suspended_at is not null) as suspended, public._billing_block_reason(o.id) as block_reason
      from public.organizations o join public.org_billing b on b.org_id = o.id order by o.name limit 1000) x;
  perform public._platform_log('billing_snapshot_viewed', null, null, null, null);
  return jsonb_build_object('rows', v, 'grace_days', public._billing_grace_days());
end;
$$;
revoke all on function public.platform_billing_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.platform_billing_snapshot() to authenticated;
