-- Stage 1: money in, money out (D-058). An append-only record of payments, failed payments and refunds taken from Stripe's webhook,
-- and a revenue overview for the platform owner. Amounts are what Stripe reports, in cents, GST included. Nothing here changes access
-- or entitlements: the subscription events still do that.

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled', 'plan_version_migration', 'revenue_viewed'));

-- No foreign key on purpose: a money record must outlive a deleted customer. Never updated or deleted.
create table public.billing_payments (
  id bigint generated always as identity primary key,
  provider_event_id text not null unique check (char_length(provider_event_id) between 1 and 200),
  kind text not null check (kind in ('payment', 'failed', 'refund')),
  org_id uuid not null,
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  stripe_ref text check (stripe_ref is null or char_length(stripe_ref) <= 200),
  livemode boolean not null,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now()
);
create index billing_payments_time on public.billing_payments (livemode, occurred_at desc);
create index billing_payments_ref on public.billing_payments (stripe_ref) where kind = 'refund';
alter table public.billing_payments enable row level security;
revoke all on public.billing_payments from public, anon, authenticated, service_role;
revoke all on sequence public.billing_payments_id_seq from public, anon, authenticated, service_role;
create trigger billing_payments_no_change before update or delete on public.billing_payments for each row execute function public._stripe_prices_immutable();
create trigger billing_payments_no_truncate before truncate on public.billing_payments for each statement execute function public._stripe_prices_immutable();

-- From the webhook (service role). Idempotent on the event id.
-- For a refund, p_amount is the TOTAL refunded so far on that charge (that is what Stripe reports); only the new part is stored, so a
-- partial refund followed by another adds up correctly and a replayed or out-of-order event never counts twice.
-- A refund names no organisation of ours, so it is matched through the Stripe customer.
create function public.record_billing_payment(
  p_event_id text, p_kind text, p_org uuid, p_customer text, p_amount integer, p_currency text, p_ref text, p_livemode boolean, p_occurred timestamptz
) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_org uuid; v_amount integer := p_amount; v_ref text := nullif(left(coalesce(p_ref, ''), 200), '');
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then raise exception 'Bad event id'; end if;
  if p_kind not in ('payment', 'failed', 'refund') then raise exception 'Bad kind'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Bad amount'; end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(v_ref, p_event_id), 1));
  if exists (select 1 from public.billing_payments where provider_event_id = p_event_id) then return 'duplicate'; end if;
  v_org := case when exists (select 1 from public.organizations where id = p_org) then p_org end;
  if v_org is null and p_customer is not null then
    select b.org_id into v_org from public.org_billing b where b.stripe_customer_id = p_customer limit 1;
  end if;
  -- The Stripe account may hold other charges (not AssetTap customers). Only our own customers are recorded.
  if v_org is null then return 'not_ours'; end if;
  if p_kind = 'refund' then
    if v_ref is null then raise exception 'A refund needs its charge'; end if;
    v_amount := p_amount - coalesce((select sum(amount_cents) from public.billing_payments where kind = 'refund' and stripe_ref = v_ref and livemode = p_livemode), 0);
    if v_amount <= 0 then return 'no_change'; end if;
  end if;
  insert into public.billing_payments (provider_event_id, kind, org_id, amount_cents, currency, stripe_ref, livemode, occurred_at)
    values (p_event_id, p_kind, v_org, v_amount, lower(p_currency), v_ref, coalesce(p_livemode, false), coalesce(p_occurred, now()));
  return 'recorded';
end;
$$;

-- The platform owner's view. p_livemode picks test or live money (never mixed). Amounts include GST.
create function public.platform_revenue_overview(p_livemode boolean) returns jsonb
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
      'mrr_cents', coalesce(sum(public._monthly_cents_v(b.plan_key, b.interval, coalesce(b.plan_version, 1))
                                 * greatest((select count(*) from public.facilities f where f.org_id = b.org_id and f.archived_at is null), 1)), 0))
      from public.org_billing b where b.status in ('active', 'past_due') and b.stripe_subscription_id is not null and b.plan_key <> 'pilot');
  return v_result;
end;
$$;

revoke all on function public.record_billing_payment(text, text, uuid, text, integer, text, text, boolean, timestamptz), public.platform_revenue_overview(boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.record_billing_payment(text, text, uuid, text, integer, text, text, boolean, timestamptz) to service_role;
grant execute on function public.platform_revenue_overview(boolean) to authenticated;
