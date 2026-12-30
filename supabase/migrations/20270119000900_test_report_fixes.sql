-- Fixes from the 30 Dec 2026 button-and-sync test on staging (test report faults 2, 3, 4 and 6). Additive: functions are replaced, one column and one grant added.

-- Fault 3: the Shared tablets page reads kiosks.dock_id, but the dock migration added the column without letting managers read it, so the whole
-- query failed and the page always said "No tablets yet". Row-level security on kiosks still limits a manager to their own facilities.
grant select (dock_id) on public.kiosks to authenticated;

-- Fault 2: a "Possible safety concern" alert is mandatory (D-078), but it was only queued when the facility's alerts switch was on, and that switch
-- starts off. It now goes out whatever the switch says (an archived facility still gets none). Personal fault-alert choices were already ignored.
create or replace function public._fault_safety_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.type = 'fault_reported' and new.note like 'Possible safety concern%' then
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select new.org_id, new.facility_id, 'fault', 'fault:' || new.id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', a.id, 'asset_name', a.name, 'facility_name', f.name, 'timezone', f.timezone, 'reported_at', new.created_at, 'severity', 'safety'), now()
        from public.assets a join public.facilities f on f.id = a.facility_id
        cross join lateral public._alert_recipients(new.org_id, new.facility_id, 'fault', false, true) x
       where a.id = new.asset_id and f.archived_at is null
      on conflict (dedupe_key, recipient_user_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public._fault_safety_notify() from public, anon, authenticated, service_role;

-- Fault 4: a cancellation scheduled in the Stripe portal (ends at the end of the paid period) was invisible: the app kept saying "active" with
-- no end date. The webhook now records when the subscription is due to end, and the billing page shows it.
alter table public.org_billing add column cancel_at timestamptz;

create function public.record_billing_cancel_at(p_org uuid, p_subscription text, p_cancel_at timestamptz, p_event_created timestamptz) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.org_billing;
begin
  select * into b from public.org_billing where org_id = p_org for update;
  -- Only the organisation's current subscription, and never from an event older than the last one applied (Stripe can deliver out of order).
  if b.org_id is null or b.stripe_subscription_id is distinct from p_subscription then return 'ignored'; end if;
  if b.last_event_at is not null and p_event_created < b.last_event_at then return 'stale'; end if;
  if b.cancel_at is not distinct from p_cancel_at then return 'unchanged'; end if;
  update public.org_billing set cancel_at = p_cancel_at, updated_at = now() where org_id = p_org;
  return 'recorded';
end;
$$;
revoke all on function public.record_billing_cancel_at(uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.record_billing_cancel_at(uuid, text, timestamptz, timestamptz) to service_role;

-- Same as 20261222000100, plus 'cancel_at' (only while the subscription is still running).
create or replace function public.get_billing_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  p public.plans;
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  select * into b from public.org_billing where org_id = p_org;
  select * into p from public.plans where key = coalesce(b.plan_key, 'pilot');
  return jsonb_build_object(
    'plan_key', p.key, 'plan_name', p.name, 'status', coalesce(b.status, 'none'), 'interval', b.interval,
    'current_period_end', b.current_period_end, 'past_due_since', b.past_due_since,
    'cancel_at', case when b.status in ('active', 'past_due') then b.cancel_at end,
    'blocked_reason', public._billing_block_reason(p_org),
    'limits', jsonb_build_object('facilities', p.max_facilities, 'assets', p.max_assets, 'staff', p.max_staff, 'kiosks', p.max_kiosks),
    'usage', jsonb_build_object(
      'facilities', (select count(*) from public.facilities where org_id = p_org and archived_at is null),
      'assets', (select count(*) from public.assets where org_id = p_org and status <> 'retired'),
      'staff', (select count(*) from public.staff where org_id = p_org and active),
      'kiosks', (select count(*) from public.kiosks where org_id = p_org and revoked_at is null)));
end;
$$;

-- Fault 6: after a subscription ended within two hours of a checkout, the owner saw "We're waiting for the payment provider to confirm your
-- payment" on a 5-second refresh loop. Same as 20270101000100 except for the "processing" rule.
create or replace function public.get_activation_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  p public.plans;
  v_state text;
  v_pending public.billing_checkouts;
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  select * into b from public.org_billing where org_id = p_org;
  select * into p from public.plans where key = coalesce(b.plan_key, 'pilot');
  select * into v_pending from public.billing_checkouts c where c.org_id = p_org and c.created_at > now() - interval '2 hours' order by c.created_at desc limit 1;
  v_state := case
    when b.org_id is null then 'payment_required'
    when b.suspended_at is not null or b.status = 'suspended' then 'suspended'
    when b.status = 'cancelled' then 'cancelled'
    when b.plan_key = 'pilot' and b.status = 'active' then 'pilot'
    when b.status = 'past_due' then case when public._billing_block_reason(p_org) is null then 'past_due_grace' else 'past_due_restricted' end
    when b.status = 'active' then 'active'
    else 'payment_required' end;
  -- Waiting for the payment provider until a subscription event after the checkout began says it is paid (active) OR has ended (cancelled).
  -- An "incomplete" event (for example 3D Secure still running) keeps it waiting, as before. Before this, an ended subscription kept showing
  -- "waiting for your payment" for two hours (test report fault 6).
  if v_pending.id is not null and v_state in ('payment_required', 'cancelled')
     and not (b.stripe_subscription_id is not null and b.last_event_at is not null and b.last_event_at >= v_pending.created_at and b.status in ('active', 'cancelled')) then
    v_state := 'processing';
  end if;
  return jsonb_build_object(
    'state', v_state, 'plan_key', p.key, 'plan_name', p.name, 'interval', b.interval, 'status', coalesce(b.status, 'none'),
    'trial_ends_at', null, 'current_period_end', b.current_period_end, 'past_due_since', b.past_due_since,
    'grace_ends_at', case when b.status = 'past_due' and b.past_due_since is not null then b.past_due_since + make_interval(days => public._billing_grace_days()) end,
    'restricted_reason', public._billing_block_reason(p_org),
    'has_payment_account', b.stripe_customer_id is not null,
    'operational', public._org_operational(p_org),
    'activated_at', b.activated_at,
    'setup_fee_due', b.activated_at is null and b.setup_fee_paid_at is null and b.setup_fee_waived_at is null,
    'setup_fee_waived', b.setup_fee_waived_at is not null,
    'pending_checkout', case when v_pending.id is not null then jsonb_build_object('plan', v_pending.plan_key, 'interval', v_pending.interval, 'started_at', v_pending.created_at) end,
    'facilities', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'plan_key', (public._facility_plan(f.id)).key, 'plan_name', (public._facility_plan(f.id)).name,
        'asset_limit', public._facility_asset_limit(f.id),
        'active_assets', (select count(*) from public.assets a where a.facility_id = f.id and a.status <> 'retired')) order by f.name)
      from public.facilities f where f.org_id = p_org and f.archived_at is null), '[]'::jsonb));
end;
$$;

