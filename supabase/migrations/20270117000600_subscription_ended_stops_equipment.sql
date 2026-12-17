-- Owner decision (12 Dec 2026): when an organisation's subscription has ended (cancelled) or the organisation is suspended, equipment can no longer
-- be collected or returned by anyone. This reverses the earlier rule that returns always work for restricted customers (recorded in D-095).
-- Items out at that moment stay recorded as out; everything resumes the moment the subscription is active again. Managers can still sign in to
-- look at billing and start a new subscription. Enforced where the record is written, so every route (QR, kiosk, passkey, dock, manager action) obeys it.

create function public._org_subscription_ended(p_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.org_billing b where b.org_id = p_org and (b.status in ('cancelled', 'suspended') or b.suspended_at is not null))
$$;

create function public._asset_events_subscription_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.type in ('collected', 'returned') and public._org_subscription_ended(new.org_id) then
    raise exception 'The subscription has ended' using errcode = 'AT104';
  end if;
  return new;
end;
$$;
create trigger asset_events_subscription_guard before insert on public.asset_events
  for each row execute function public._asset_events_subscription_guard();
revoke all on function public._org_subscription_ended(uuid), public._asset_events_subscription_guard() from public, anon, authenticated, service_role;

-- A plain message for staff instead of a generic error. Nothing is recorded.
create or replace function public._perform_asset_action_shift(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text, p_kiosk_id uuid, p_asset_id uuid, p_note text, p_to_ref text
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
begin
  return public._perform_asset_action_shift_impl(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
exception
  when sqlstate 'AT101' then
    return public._fail('no_shift_running', 'No shift is running right now, so this can''t be collected yet. Please ask your manager.');
  when sqlstate 'AT102' then
    return public._fail('shift_unavailable', 'That shift is not running now. Please choose your shift again.');
  when sqlstate 'AT103' then
    return public._fail('double_shift_not_allowed', 'That double shift is not set up. Please choose one shift, or ask your manager.');
  when sqlstate 'AT104' then
    return public._fail('subscription_ended', 'This organisation''s AssetTap subscription has ended, so equipment can''t be collected or returned right now. Please tell your manager.');
end;
$$;
revoke all on function public._perform_asset_action_shift(text, text, text, text, text, text, uuid, uuid, text, text) from public, anon, authenticated, service_role;

-- Manager-facing messages no longer say that collecting and returning still works for an ended or suspended organisation.
create or replace function public._billing_block_reason(p_org uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare b public.org_billing;
begin
  select * into b from public.org_billing where org_id = p_org;
  if b.org_id is null then return null; end if;
  if b.suspended_at is not null or b.status = 'suspended' then return 'This organisation is suspended, so equipment can''t be collected or returned. Please contact AssetTap support.'; end if;
  if b.status = 'cancelled' then return 'The subscription has ended, so nothing new can be added and equipment can''t be collected or returned. Choose a plan to start again.'; end if;
  if b.status = 'trialing' and b.trial_ends_at is not null and now() > b.trial_ends_at then
    return 'Your free trial has ended, so nothing new can be added. Choose a plan to continue. Collecting and returning equipment still works.';
  end if;
  if b.status = 'past_due' and b.past_due_since is not null
     and now() > b.past_due_since + make_interval(days => public._billing_grace_days()) then
    return 'The last payment has not gone through, so nothing new can be added. Collecting and returning equipment still works.';
  end if;
  return null;
end;
$$;
