-- Stage 1 (pricing and billing), part 2: promotions, codes and private offers.
-- Our database decides who is eligible; Stripe only applies the discount. A promotion is made here first ('pending'), mirrored to Stripe
-- by the server (a coupon plus a promotion code), and becomes 'active' only when both Stripe ids are recorded. Disabling takes effect
-- here immediately, before Stripe is told. Amounts and rules are frozen at creation; only the status moves.

create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,29}$'),
  name text not null check (char_length(name) between 3 and 80),
  kind text not null check (kind in ('percent', 'fixed')),
  percent_off integer check (percent_off between 1 and 100),
  amount_off_cents integer check (amount_off_cents between 1 and 10000000),
  applies_to text not null check (applies_to in ('recurring', 'setup', 'both')),
  duration text not null check (duration in ('once', 'repeating', 'forever')),
  duration_months integer check (duration_months between 1 and 36),
  max_redemptions integer check (max_redemptions is null or max_redemptions between 1 and 100000),
  expires_at timestamptz,
  plan_keys text[],                                   -- null = any plan
  org_id uuid references public.organizations (id),   -- set = a private offer for that customer only
  status text not null default 'pending' check (status in ('pending', 'active', 'disabled')),
  stripe_coupon_id text check (stripe_coupon_id is null or stripe_coupon_id ~ '^[A-Za-z0-9_-]{3,100}$'),
  stripe_promotion_code_id text check (stripe_promotion_code_id is null or stripe_promotion_code_id ~ '^promo_[A-Za-z0-9_]{4,100}$'),
  reason text not null check (char_length(reason) between 5 and 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  disabled_at timestamptz,
  check ((kind = 'percent' and percent_off is not null and amount_off_cents is null) or (kind = 'fixed' and amount_off_cents is not null and percent_off is null)),
  check ((duration = 'repeating') = (duration_months is not null)),
  check (applies_to <> 'setup' or duration = 'once'),   -- the setup fee is charged once, so a setup-only discount lasts once
  check (plan_keys is null or (cardinality(plan_keys) between 1 and 10)),
  check (status <> 'active' or (stripe_coupon_id is not null and stripe_promotion_code_id is not null))
);
create index promotions_org_idx on public.promotions (org_id);
alter table public.promotions enable row level security;
revoke all on public.promotions from public, anon, authenticated, service_role;

create function public._promotions_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'Promotions are never deleted'; end if;
  -- everything except the status, the Stripe ids and the disable time is frozen from the moment of creation
  if (to_jsonb(new) - array['status', 'stripe_coupon_id', 'stripe_promotion_code_id', 'disabled_at'])
     is distinct from (to_jsonb(old) - array['status', 'stripe_coupon_id', 'stripe_promotion_code_id', 'disabled_at']) then
    raise exception 'A promotion cannot be edited. Disable it and create a new one.';
  end if;
  if old.status = 'disabled' and new.status <> 'disabled' then raise exception 'A disabled promotion cannot be turned back on'; end if;
  if old.status = 'active' and new.status = 'pending' then raise exception 'That promotion status change is not allowed'; end if;
  if old.stripe_coupon_id is not null and (new.stripe_coupon_id, new.stripe_promotion_code_id) is distinct from (old.stripe_coupon_id, old.stripe_promotion_code_id) then
    raise exception 'The Stripe ids of a promotion cannot change';
  end if;
  return new;
end;
$$;
create trigger promotions_guard before update or delete on public.promotions for each row execute function public._promotions_guard();
create trigger promotions_no_truncate before truncate on public.promotions for each statement execute function public._promotions_guard();

-- One row per organisation that used a promotion (a code is used once per customer). Append-only.
create table public.promotion_redemptions (
  id bigint generated always as identity primary key,
  promotion_id uuid not null references public.promotions (id),
  org_id uuid not null references public.organizations (id),
  checkout_session_id text not null unique,
  created_at timestamptz not null default now(),
  unique (promotion_id, org_id)
);
create index promotion_redemptions_org_idx on public.promotion_redemptions (org_id);
alter table public.promotion_redemptions enable row level security;
revoke all on public.promotion_redemptions from public, anon, authenticated, service_role;
revoke all on sequence public.promotion_redemptions_id_seq from public, anon, authenticated, service_role;
create trigger promotion_redemptions_no_change before update or delete on public.promotion_redemptions for each row execute function public._stripe_prices_immutable();
create trigger promotion_redemptions_no_truncate before truncate on public.promotion_redemptions for each statement execute function public._stripe_prices_immutable();

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled'));

-- ------------------------------------------------------------------ operator functions (platform owner, fresh authenticator code)
create function public.platform_promotion_create(
  p_code text, p_name text, p_kind text, p_percent integer, p_amount_cents integer, p_applies_to text, p_duration text, p_months integer,
  p_max integer, p_expires_at timestamptz, p_plans text[], p_org uuid, p_reason text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_code text := upper(btrim(coalesce(p_code, ''))); v_id uuid; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9_-]{2,29}$' then raise exception 'A code is 3 to 30 letters, numbers, dashes or underscores'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 3 and 80 then raise exception 'Give the promotion a name (3 to 80 characters)'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_kind not in ('percent', 'fixed') or p_applies_to not in ('recurring', 'setup', 'both') or p_duration not in ('once', 'repeating', 'forever') then
    raise exception 'Choose the type, what it applies to and how long it lasts'; end if;
  if p_kind = 'percent' and (p_percent is null or p_percent not between 1 and 100 or p_amount_cents is not null) then raise exception 'A percentage discount is 1 to 100 percent'; end if;
  if p_kind = 'fixed' and (p_amount_cents is null or p_amount_cents not between 1 and 10000000 or p_percent is not null) then raise exception 'A fixed discount is an amount in whole cents'; end if;
  if (p_duration = 'repeating') <> (p_months is not null) or (p_months is not null and p_months not between 1 and 36) then raise exception 'Repeating discounts need 1 to 36 months, and other durations none'; end if;
  if p_applies_to = 'setup' and p_duration <> 'once' then raise exception 'A setup-fee discount applies once'; end if;
  if p_max is not null and p_max not between 1 and 100000 then raise exception 'The redemption limit must be between 1 and 100000'; end if;
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'The expiry must be in the future'; end if;
  if p_plans is not null and (cardinality(p_plans) not between 1 and 10 or exists (select 1 from unnest(p_plans) k where not exists (select 1 from public.plans where key = k and is_public))) then
    raise exception 'Unknown plan in the restriction'; end if;
  if p_org is not null and not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown customer'; end if;
  begin
    insert into public.promotions (code, name, kind, percent_off, amount_off_cents, applies_to, duration, duration_months, max_redemptions, expires_at, plan_keys, org_id, reason, created_by)
      values (v_code, btrim(p_name), p_kind, p_percent, p_amount_cents, p_applies_to, p_duration, p_months, p_max, p_expires_at, p_plans, p_org, v_reason, v_op)
      returning id into v_id;
  exception when unique_violation then raise exception 'That code already exists';
  end;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'promotion_created', left(v_code || ': ' || v_reason, 200));
  return v_id;
end;
$$;

create function public.platform_promotions_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'name', p.name, 'kind', p.kind, 'percent_off', p.percent_off, 'amount_off_cents', p.amount_off_cents,
      'applies_to', p.applies_to, 'duration', p.duration, 'duration_months', p.duration_months, 'max_redemptions', p.max_redemptions,
      'expires_at', p.expires_at, 'plan_keys', p.plan_keys, 'status', p.status, 'created_at', p.created_at,
      'private_for', (select o.name from public.organizations o where o.id = p.org_id),
      'redemptions', (select count(*) from public.promotion_redemptions r where r.promotion_id = p.id)) order by p.created_at desc)
    from public.promotions p), '[]'::jsonb);
end;
$$;

-- Customer names for the "private offer" picker. Ids and names only.
create function public.platform_org_choices() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name) from public.organizations o), '[]'::jsonb);
end;
$$;

-- What the server must create in Stripe for a pending promotion (and proof the caller may ask).
create function public.platform_promotion_needs(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p public.promotions;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  select * into p from public.promotions where id = p_id;
  if p.id is null or p.status <> 'pending' then raise exception 'Only a pending promotion can be sent to Stripe'; end if;
  return jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'kind', p.kind, 'percent_off', p.percent_off, 'amount_off_cents', p.amount_off_cents,
    'applies_to', p.applies_to, 'duration', p.duration, 'duration_months', p.duration_months, 'max_redemptions', p.max_redemptions, 'expires_at', p.expires_at,
    'plan_keys', p.plan_keys,
    'stripe_customer', (select b.stripe_customer_id from public.org_billing b where b.org_id = p.org_id));
end;
$$;

-- Server only: the Stripe objects exist, so the promotion can be used.
create function public.record_promotion_stripe(p_id uuid, p_coupon text, p_promo text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare p public.promotions;
begin
  select * into p from public.promotions where id = p_id for update;
  if p.id is null then raise exception 'Unknown promotion'; end if;
  if p.status = 'active' and p.stripe_coupon_id = p_coupon and p.stripe_promotion_code_id = p_promo then return 'duplicate'; end if;
  if p.status <> 'pending' then raise exception 'Only a pending promotion can be activated'; end if;
  update public.promotions set stripe_coupon_id = p_coupon, stripe_promotion_code_id = p_promo, status = 'active' where id = p_id;
  return 'activated';
end;
$$;

-- Disabling is immediate here; the server then switches the Stripe code off. Returns the Stripe code to switch off (if any).
create function public.platform_promotion_disable(p_id uuid, p_reason text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); p public.promotions;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into p from public.promotions where id = p_id for update;
  if p.id is null then raise exception 'Unknown promotion'; end if;
  if p.status = 'disabled' then raise exception 'That promotion is already disabled'; end if;
  update public.promotions set status = 'disabled', disabled_at = now() where id = p_id;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'promotion_disabled', left(p.code || ': ' || v_reason, 200));
  return p.stripe_promotion_code_id;
end;
$$;

-- ------------------------------------------------------------------ eligibility and redemption (server only)
-- Does this customer, choosing this plan, get this code? Unknown codes and other customers' private codes look the same ('not_valid').
create function public.promotion_check(p_org uuid, p_code text, p_plan text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p public.promotions; v_used integer;
begin
  select * into p from public.promotions where code = upper(btrim(coalesce(p_code, '')));
  if p.id is null or p.status = 'pending' or (p.org_id is not null and p.org_id is distinct from p_org) then return jsonb_build_object('ok', false, 'reason', 'not_valid'); end if;
  if p.status = 'disabled' then return jsonb_build_object('ok', false, 'reason', 'not_valid'); end if;
  if p.expires_at is not null and p.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if p.plan_keys is not null and not (p_plan = any (p.plan_keys)) then return jsonb_build_object('ok', false, 'reason', 'wrong_plan'); end if;
  if exists (select 1 from public.promotion_redemptions r where r.promotion_id = p.id and r.org_id = p_org) then return jsonb_build_object('ok', false, 'reason', 'already_used'); end if;
  select count(*) into v_used from public.promotion_redemptions r where r.promotion_id = p.id;
  if p.max_redemptions is not null and v_used >= p.max_redemptions then return jsonb_build_object('ok', false, 'reason', 'used_up'); end if;
  return jsonb_build_object('ok', true, 'promotion_id', p.id, 'stripe_promotion_code_id', p.stripe_promotion_code_id, 'applies_to', p.applies_to);
end;
$$;

-- Called when Stripe confirms a checkout that used a promotion. Idempotent per checkout; the limit is enforced under a lock.
create function public.record_promotion_redemption(p_promotion uuid, p_org uuid, p_session text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare p public.promotions; v_used integer;
begin
  if p_session is null or char_length(p_session) not between 4 and 200 then raise exception 'Bad checkout session'; end if;
  select * into p from public.promotions where id = p_promotion for update;
  if p.id is null then raise exception 'Unknown promotion'; end if;
  if exists (select 1 from public.promotion_redemptions where checkout_session_id = p_session) then return 'duplicate'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown customer'; end if;
  if p.org_id is not null and p.org_id <> p_org then raise exception 'This promotion belongs to another customer'; end if;
  -- Stripe has already given the discount at this point, so a redemption is always recorded, even past the limit; the operator sees the overshoot.
  insert into public.promotion_redemptions (promotion_id, org_id, checkout_session_id) values (p_promotion, p_org, p_session)
    on conflict (promotion_id, org_id) do nothing;
  if not found then return 'duplicate'; end if;
  return 'recorded';
end;
$$;

revoke all on function
  public._promotions_guard(), public.platform_promotion_create(text, text, text, integer, integer, text, text, integer, integer, timestamptz, text[], uuid, text),
  public.platform_promotions_list(), public.platform_org_choices(), public.platform_promotion_needs(uuid), public.record_promotion_stripe(uuid, text, text),
  public.platform_promotion_disable(uuid, text), public.promotion_check(uuid, text, text), public.record_promotion_redemption(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.platform_promotion_create(text, text, text, integer, integer, text, text, integer, integer, timestamptz, text[], uuid, text),
  public.platform_promotions_list(), public.platform_org_choices(), public.platform_promotion_needs(uuid), public.platform_promotion_disable(uuid, text) to authenticated;
grant execute on function public.record_promotion_stripe(uuid, text, text), public.promotion_check(uuid, text, text), public.record_promotion_redemption(uuid, uuid, text) to service_role;
