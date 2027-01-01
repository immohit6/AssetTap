-- Owner decision (12 Dec 2026, D-095 follow-up): a 7 day wind-down. When a subscription ends (cancelled) or the organisation is suspended, new collecting
-- stops straight away, but returns keep working for 7 days so equipment can come back; after that returns stop too. The date it ended is recorded here.

alter table public.org_billing add column ended_at timestamptz;
update public.org_billing set ended_at = coalesce(suspended_at, updated_at) where status in ('cancelled', 'suspended') or suspended_at is not null;

create function public._wind_down_days() returns integer language sql immutable set search_path = pg_temp as $$ select 7 $$;

create function public._org_billing_ended_at() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status in ('cancelled', 'suspended') or new.suspended_at is not null then
    new.ended_at := coalesce(new.ended_at, now());   -- on an update new.ended_at starts as the old value, so the first moment is kept
  else
    new.ended_at := null;                      -- an active subscription again: the clock is cleared
  end if;
  return new;
end;
$$;
create trigger org_billing_ended_at before insert or update on public.org_billing
  for each row execute function public._org_billing_ended_at();

create or replace function public._asset_events_subscription_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.org_billing; v_end timestamptz;
begin
  if new.type not in ('collected', 'returned') then return new; end if;
  select * into b from public.org_billing where org_id = new.org_id;
  if b.org_id is null or not (b.status in ('cancelled', 'suspended') or b.suspended_at is not null) then return new; end if;
  v_end := coalesce(b.ended_at, now()) + make_interval(days => public._wind_down_days());
  if new.type = 'returned' and now() < v_end then
    -- Wind-down: the return is allowed, and the staff screen is told how long is left.
    perform set_config('assettap.wind_down_days_left', greatest(1, ceil(extract(epoch from (v_end - now())) / 86400))::text, true);
    return new;
  end if;
  raise exception 'The subscription has ended' using errcode = 'AT104';
end;
$$;

-- Where the organisation stands, for the manager billing page. Any member of the organisation can read it.
create function public.billing_wind_down(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare b public.org_billing; v_end timestamptz;
begin
  if p_org is null or not public.is_org_member(p_org) then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into b from public.org_billing where org_id = p_org;
  if b.org_id is null or not (b.status in ('cancelled', 'suspended') or b.suspended_at is not null) then
    return jsonb_build_object('state', 'none');
  end if;
  v_end := coalesce(b.ended_at, now()) + make_interval(days => public._wind_down_days());
  return jsonb_build_object(
    'state', case when now() < v_end then 'winding_down' else 'stopped' end,
    'ended_at', b.ended_at, 'returns_until', v_end,
    'days_left', case when now() < v_end then greatest(1, ceil(extract(epoch from (v_end - now())) / 86400))::integer else 0 end,
    'suspended', (b.suspended_at is not null or b.status = 'suspended'));
end;
$$;
revoke all on function public.billing_wind_down(uuid) from public, anon, authenticated, service_role;
grant execute on function public.billing_wind_down(uuid) to authenticated;
revoke all on function public._wind_down_days(), public._org_billing_ended_at(), public._asset_events_subscription_guard() from public, anon, authenticated, service_role;

create or replace function public._perform_asset_action_shift(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text, p_kiosk_id uuid, p_asset_id uuid, p_note text, p_to_ref text
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare v jsonb; v_left text;
begin
  perform set_config('assettap.wind_down_days_left', '', true);
  v := public._perform_asset_action_shift_impl(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
  v_left := nullif(current_setting('assettap.wind_down_days_left', true), '');
  if v_left is not null and coalesce(v ->> 'ok', 'false') = 'true' then
    v := v || jsonb_build_object('notice', format('This organisation''s AssetTap subscription has ended. Returns will stop working in %s day%s. Please tell your manager.', v_left, case when v_left = '1' then '' else 's' end));
  end if;
  return v;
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

create or replace function public._billing_block_reason(p_org uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare b public.org_billing;
begin
  select * into b from public.org_billing where org_id = p_org;
  if b.org_id is null then return null; end if;
  if b.suspended_at is not null or b.status = 'suspended' then return 'This organisation is suspended, so equipment can''t be collected. Returns stop working 7 days after the suspension began. Please contact AssetTap support.'; end if;
  if b.status = 'cancelled' then return 'The subscription has ended, so nothing new can be added and equipment can''t be collected. Returns keep working for 7 days, then stop. Choose a plan to start again.'; end if;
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
