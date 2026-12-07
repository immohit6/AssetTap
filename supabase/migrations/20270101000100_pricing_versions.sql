-- Stage 1 (pricing and billing), part 1: plan versions, Stripe price records, per-plan setup fees and waivers.
-- Additive. Nothing here changes what any customer pays or sees until the owner PUBLISHES a version from the operator portal.
-- Decisions: D-053 (prices AUD ex GST: Essential $29 + $99 setup, Standard $49 + $199, Professional $89 + $299; existing customers
-- keep their price; internal plan keys stay starter / professional / business).
--   * plans              : stays the stable identity AND the currently published price/limits (everything that reads it keeps working).
--   * plan_versions      : every version ever drafted, scheduled, published or retired. Economic columns are frozen once published.
--   * stripe_prices      : the Stripe Price object for each version slot (monthly, annual, setup). Never edited, only added.
--   * org_billing.plan_version : which version a subscription started on (grandfathering).

-- ------------------------------------------------------------------ stale trial setting (audit S-6): no free trials exist (D-051)
update public.commercial_settings set int_value = 0, note = 'Unused. AssetTap offers no free trials (D-051).', updated_at = now() where key = 'trial_days';

-- ------------------------------------------------------------------ plan versions
create table public.plan_versions (
  plan_key text not null references public.plans (key),
  version integer not null check (version >= 1),
  status text not null check (status in ('draft', 'scheduled', 'published', 'retired')),
  display_name text not null check (char_length(display_name) between 2 and 40),
  monthly_cents integer not null check (monthly_cents between 0 and 10000000),
  annual_cents integer not null check (annual_cents between 0 and 100000000),
  setup_fee_cents integer not null default 0 check (setup_fee_cents between 0 and 10000000),
  max_assets integer check (max_assets is null or max_assets between 1 and 100000),   -- active items per facility; null = unlimited
  effective_from timestamptz,
  note text check (note is null or char_length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  retired_at timestamptz,
  primary key (plan_key, version),
  check (status <> 'scheduled' or effective_from is not null)
);
-- One unpublished version per plan at a time keeps the portal unambiguous.
create unique index plan_versions_one_open_idx on public.plan_versions (plan_key) where status in ('draft', 'scheduled');
create unique index plan_versions_one_published_idx on public.plan_versions (plan_key) where status = 'published';
alter table public.plan_versions enable row level security;
revoke all on public.plan_versions from public, anon, authenticated, service_role;

-- History so far: every plan_price_history row is a version. The row matching the plan's current version is the published one.
-- (Setup fees were not recorded before this migration, so 0 here; the old fee, if any, lived in an environment variable.)
insert into public.plan_versions (plan_key, version, status, display_name, monthly_cents, annual_cents, setup_fee_cents, max_assets, effective_from, published_at, retired_at, note)
  select h.plan_key, h.version,
         case when h.version = p.version then 'published' else 'retired' end,
         p.name, h.monthly_cents, h.annual_cents, 0, h.max_assets, h.effective_from,
         case when h.version = p.version then h.effective_from end,
         case when h.version <> p.version then h.effective_from end,
         'Existing price before plan versions were introduced'
  from public.plan_price_history h join public.plans p on p.key = h.plan_key;

-- The new prices (D-053) as DRAFTS. Nothing changes for anyone until the owner publishes them. Annual stays at 10 months of the monthly price
-- (the existing "2 months free" rule); the owner can edit these drafts before publishing.
insert into public.plan_versions (plan_key, version, status, display_name, monthly_cents, annual_cents, setup_fee_cents, max_assets, note) values
  ('starter',      (select version + 1 from public.plans where key = 'starter'),      'draft', 'Essential',    2900, 29000,  9900,  10,  'D-053 price, 7 Dec 2026'),
  ('professional', (select version + 1 from public.plans where key = 'professional'), 'draft', 'Standard',     4900, 49000, 19900,  30,  'D-053 price, 7 Dec 2026'),
  ('business',     (select version + 1 from public.plans where key = 'business'),     'draft', 'Professional', 8900, 89000, 29900, 100,  'D-053 price, 7 Dec 2026');

create function public._plan_versions_guard() returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'Plan versions are never deleted'; end if;
  if (to_jsonb(new) - array['status', 'effective_from', 'published_at', 'retired_at', 'display_name', 'monthly_cents', 'annual_cents', 'setup_fee_cents', 'max_assets', 'note'])
     is distinct from (to_jsonb(old) - array['status', 'effective_from', 'published_at', 'retired_at', 'display_name', 'monthly_cents', 'annual_cents', 'setup_fee_cents', 'max_assets', 'note']) then
    raise exception 'A plan version''s identity cannot change';
  end if;
  if old.status = 'draft' then
    if new.status not in ('draft', 'scheduled', 'published', 'retired') then raise exception 'Bad status'; end if;
    -- Prices already created in Stripe belong to these exact amounts; a draft with prices cannot change them.
    if (new.monthly_cents, new.annual_cents, new.setup_fee_cents) is distinct from (old.monthly_cents, old.annual_cents, old.setup_fee_cents)
       and exists (select 1 from public.stripe_prices s where s.plan_key = old.plan_key and s.version = old.version) then
      raise exception 'Prices for this version already exist in Stripe. Discard this draft and start a new one to change an amount.';
    end if;
    return new;
  end if;
  -- Once scheduled or published the amounts, limits and name are frozen. Only the lifecycle moves.
  if (new.display_name, new.monthly_cents, new.annual_cents, new.setup_fee_cents, new.max_assets, new.note)
     is distinct from (old.display_name, old.monthly_cents, old.annual_cents, old.setup_fee_cents, old.max_assets, old.note) then
    raise exception 'A scheduled or published plan version cannot be edited. Create a new version instead.';
  end if;
  if not ((old.status = 'scheduled' and new.status in ('scheduled', 'published', 'retired'))
       or (old.status = 'published' and new.status in ('published', 'retired'))
       or (old.status = 'retired' and new.status = 'retired')) then
    raise exception 'That plan version status change is not allowed';
  end if;
  if old.status = 'retired' and (new.retired_at, new.published_at, new.effective_from) is distinct from (old.retired_at, old.published_at, old.effective_from) then
    raise exception 'A retired plan version cannot change';
  end if;
  return new;
end;
$$;
create trigger plan_versions_guard before update or delete on public.plan_versions for each row execute function public._plan_versions_guard();
create trigger plan_versions_no_truncate before truncate on public.plan_versions for each statement execute function public._plan_versions_guard();

-- ------------------------------------------------------------------ Stripe prices (one per version slot; never edited)
create table public.stripe_prices (
  stripe_price_id text primary key check (stripe_price_id ~ '^price_[A-Za-z0-9_]{4,200}$'),
  plan_key text not null,
  version integer not null,
  kind text not null check (kind in ('recurring', 'setup')),
  interval text not null check (interval in ('monthly', 'annual', 'once')),
  amount_cents integer not null check (amount_cents >= 0),
  livemode boolean not null,
  created_at timestamptz not null default now(),
  foreign key (plan_key, version) references public.plan_versions (plan_key, version),
  unique (plan_key, version, kind, interval, livemode),
  check ((kind = 'recurring' and interval in ('monthly', 'annual')) or (kind = 'setup' and interval = 'once'))
);
alter table public.stripe_prices enable row level security;
revoke all on public.stripe_prices from public, anon, authenticated, service_role;
create function public._stripe_prices_immutable() returns trigger language plpgsql set search_path = public, pg_temp
as $$ begin raise exception 'stripe_prices is append-only'; end; $$;
create trigger stripe_prices_no_change before update or delete on public.stripe_prices for each row execute function public._stripe_prices_immutable();
create trigger stripe_prices_no_truncate before truncate on public.stripe_prices for each statement execute function public._stripe_prices_immutable();

-- One Stripe Product per plan (and one for its setup fee) and mode, created once and then reused by every version's prices. Prices made with
-- an inline product become that product's default price, which Stripe will not let anyone archive, so products are made explicitly.
create table public.stripe_products (
  plan_key text not null references public.plans (key),
  kind text not null check (kind in ('plan', 'setup')),
  livemode boolean not null,
  stripe_product_id text not null unique check (stripe_product_id ~ '^prod_[A-Za-z0-9_]{4,200}$'),
  created_at timestamptz not null default now(),
  primary key (plan_key, kind, livemode)
);
alter table public.stripe_products enable row level security;
revoke all on public.stripe_products from public, anon, authenticated, service_role;
create trigger stripe_products_no_change before update or delete on public.stripe_products for each row execute function public._stripe_prices_immutable();
create trigger stripe_products_no_truncate before truncate on public.stripe_products for each statement execute function public._stripe_prices_immutable();

-- ------------------------------------------------------------------ subscriptions remember their version; setup fee waivers
alter table public.org_billing
  add column plan_version integer,
  add column setup_fee_waived_at timestamptz,
  add column setup_fee_waived_by uuid,
  add column setup_fee_waiver_reason text check (setup_fee_waiver_reason is null or char_length(setup_fee_waiver_reason) between 5 and 300);
-- Everyone already on a plan started on that plan's current version (there has only been one).
update public.org_billing b set plan_version = p.version from public.plans p where p.key = b.plan_key;

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived'));

-- ------------------------------------------------------------------ publishing (internal)
create function public._apply_plan_version(p_plan text, p_version integer) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v public.plan_versions;
begin
  select * into v from public.plan_versions where plan_key = p_plan and version = p_version for update;
  if v.plan_key is null or v.status not in ('draft', 'scheduled') then raise exception 'That version cannot be published'; end if;
  update public.plan_versions set status = 'retired', retired_at = now() where plan_key = p_plan and status = 'published';
  update public.plan_versions set status = 'published', published_at = now(), effective_from = coalesce(effective_from, now()) where plan_key = p_plan and version = p_version;
  update public.plans set name = v.display_name, monthly_cents = v.monthly_cents, annual_cents = v.annual_cents, max_assets = v.max_assets, version = v.version
    where key = p_plan;
  insert into public.plan_price_history (plan_key, version, monthly_cents, annual_cents, max_assets) values (p_plan, v.version, v.monthly_cents, v.annual_cents, v.max_assets)
    on conflict (plan_key, version) do nothing;
end;
$$;

-- ------------------------------------------------------------------ operator functions (platform OWNER only; fresh authenticator code for changes)
create function public.platform_pricing_overview() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return jsonb_build_object('plans', coalesce((select jsonb_agg(jsonb_build_object(
    'key', p.key, 'current_version', p.version,
    'versions', (select coalesce(jsonb_agg(jsonb_build_object(
        'version', v.version, 'status', v.status, 'display_name', v.display_name, 'monthly_cents', v.monthly_cents, 'annual_cents', v.annual_cents,
        'setup_fee_cents', v.setup_fee_cents, 'max_assets', v.max_assets, 'effective_from', v.effective_from, 'published_at', v.published_at, 'note', v.note,
        'prices', (select coalesce(jsonb_agg(jsonb_build_object('kind', s.kind, 'interval', s.interval, 'livemode', s.livemode, 'amount_cents', s.amount_cents) order by s.kind, s.interval), '[]'::jsonb)
                   from public.stripe_prices s where s.plan_key = v.plan_key and s.version = v.version),
        'subscribers', (select count(*) from public.org_billing b where b.plan_key = v.plan_key and coalesce(b.plan_version, p.version) = v.version and b.status in ('active', 'past_due'))
      ) order by v.version desc), '[]'::jsonb) from public.plan_versions v where v.plan_key = p.key))
    order by p.sort_order) from public.plans p where p.is_public), '[]'::jsonb));
end;
$$;

-- Create or replace THE open draft of a plan. Amounts are integer AUD cents, ex GST.
create function public.platform_plan_version_save(
  p_plan text, p_display_name text, p_monthly integer, p_annual integer, p_setup integer, p_max_assets integer, p_note text
) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_open public.plan_versions; v_next integer; v_name text := btrim(coalesce(p_display_name, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
  if char_length(v_name) not between 2 and 40 then raise exception 'Give the plan a display name (2 to 40 characters)'; end if;
  if p_monthly is null or p_monthly not between 0 and 10000000 or p_annual is null or p_annual not between 0 and 100000000
     or p_setup is null or p_setup not between 0 and 10000000 then raise exception 'Enter amounts in whole cents, not negative'; end if;
  if p_max_assets is not null and p_max_assets not between 1 and 100000 then raise exception 'The item limit must be between 1 and 100000, or blank for unlimited'; end if;
  select * into v_open from public.plan_versions where plan_key = p_plan and status in ('draft', 'scheduled') for update;
  if v_open.plan_key is not null and v_open.status = 'scheduled' then raise exception 'A version is already scheduled for this plan. Discard it first.'; end if;
  if v_open.plan_key is not null then
    update public.plan_versions set display_name = v_name, monthly_cents = p_monthly, annual_cents = p_annual, setup_fee_cents = p_setup,
      max_assets = p_max_assets, note = left(p_note, 300) where plan_key = p_plan and version = v_open.version;
    v_next := v_open.version;
  else
    select max(version) + 1 into v_next from public.plan_versions where plan_key = p_plan;
    insert into public.plan_versions (plan_key, version, status, display_name, monthly_cents, annual_cents, setup_fee_cents, max_assets, note, created_by)
      values (p_plan, v_next, 'draft', v_name, p_monthly, p_annual, p_setup, p_max_assets, left(p_note, 300), v_op);
  end if;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values (v_op, 'plan_version_saved', left(p_plan || ' v' || v_next || ': ' || p_monthly || '/' || p_annual || '/' || p_setup || ' cents, ' || coalesce(p_max_assets::text, 'unlimited') || ' items', 200));
  return v_next;
end;
$$;

create function public.platform_plan_version_discard(p_plan text, p_version integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  update public.plan_versions set status = 'retired', retired_at = now()
    where plan_key = p_plan and version = p_version and status in ('draft', 'scheduled');
  if not found then raise exception 'Only a draft or scheduled version can be discarded'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plan_version_discarded', left(p_plan || ' v' || p_version || ': ' || v_reason, 200));
end;
$$;

-- What the server must create in Stripe for this draft (and proof the caller may ask). Amounts come from the database, never the browser.
create function public.platform_plan_version_stripe_needs(p_plan text, p_version integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v public.plan_versions;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  select * into v from public.plan_versions where plan_key = p_plan and version = p_version;
  if v.plan_key is null or v.status not in ('draft', 'scheduled') then raise exception 'Only an unpublished version can get Stripe prices'; end if;
  return jsonb_build_object('plan_key', v.plan_key, 'version', v.version, 'display_name', v.display_name, 'prices',
    jsonb_build_array(
      jsonb_build_object('kind', 'recurring', 'interval', 'monthly', 'amount_cents', v.monthly_cents),
      jsonb_build_object('kind', 'recurring', 'interval', 'annual', 'amount_cents', v.annual_cents))
    || case when v.setup_fee_cents > 0 then jsonb_build_array(jsonb_build_object('kind', 'setup', 'interval', 'once', 'amount_cents', v.setup_fee_cents)) else '[]'::jsonb end);
end;
$$;

-- Server only: the product for this plan, and remembering one the server just created. Two requests racing both get the stored one.
create function public.stripe_product_for(p_plan text, p_kind text, p_livemode boolean) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select stripe_product_id from public.stripe_products where plan_key = p_plan and kind = p_kind and livemode = p_livemode $$;

create function public.record_stripe_product(p_plan text, p_kind text, p_product_id text, p_livemode boolean) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.plans where key = p_plan and is_public) then raise exception 'Unknown plan'; end if;
  insert into public.stripe_products (plan_key, kind, livemode, stripe_product_id) values (p_plan, p_kind, p_livemode, p_product_id)
    on conflict (plan_key, kind, livemode) do nothing;
  return (select stripe_product_id from public.stripe_products where plan_key = p_plan and kind = p_kind and livemode = p_livemode);
end;
$$;

-- Server only: remember a Stripe Price the server just created. The amount must match the version exactly, one price per slot.
create function public.record_stripe_price(p_plan text, p_version integer, p_kind text, p_interval text, p_price_id text, p_amount integer, p_livemode boolean) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v public.plan_versions; v_expected integer; v_existing text;
begin
  select * into v from public.plan_versions where plan_key = p_plan and version = p_version;
  if v.plan_key is null or v.status not in ('draft', 'scheduled', 'published') then raise exception 'Unknown plan version'; end if;
  v_expected := case when p_kind = 'recurring' and p_interval = 'monthly' then v.monthly_cents
                     when p_kind = 'recurring' and p_interval = 'annual' then v.annual_cents
                     when p_kind = 'setup' and p_interval = 'once' then v.setup_fee_cents end;
  if v_expected is null or v_expected is distinct from p_amount then raise exception 'That price does not match the plan version'; end if;
  select stripe_price_id into v_existing from public.stripe_prices
    where plan_key = p_plan and version = p_version and kind = p_kind and interval = p_interval and livemode = p_livemode;
  if v_existing is not null then
    if v_existing <> p_price_id then raise exception 'A different Stripe price is already recorded for this slot'; end if;
    return 'duplicate';
  end if;
  insert into public.stripe_prices (stripe_price_id, plan_key, version, kind, interval, amount_cents, livemode) values (p_price_id, p_plan, p_version, p_kind, p_interval, p_amount, p_livemode);
  return 'recorded';
end;
$$;

-- Publish now, or schedule for later. Needs the Stripe prices for the chosen mode to exist already.
create function public.platform_plan_version_publish(p_plan text, p_version integer, p_effective_from timestamptz, p_livemode boolean, p_reason text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid()); v public.plan_versions; cur public.plans; v_reason text := btrim(coalesce(p_reason, ''));
  v_later boolean := p_effective_from is not null and p_effective_from > now() + interval '1 minute';
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_livemode is null then raise exception 'Say which Stripe mode these prices are for'; end if;
  select * into v from public.plan_versions where plan_key = p_plan and version = p_version for update;
  if v.plan_key is null or v.status <> 'draft' then raise exception 'Only a draft can be published'; end if;
  select * into cur from public.plans where key = p_plan for update;
  if not exists (select 1 from public.stripe_prices where plan_key = p_plan and version = p_version and kind = 'recurring' and interval = 'monthly' and livemode = p_livemode)
     or not exists (select 1 from public.stripe_prices where plan_key = p_plan and version = p_version and kind = 'recurring' and interval = 'annual' and livemode = p_livemode)
     or (v.setup_fee_cents > 0 and not exists (select 1 from public.stripe_prices where plan_key = p_plan and version = p_version and kind = 'setup' and livemode = p_livemode)) then
    raise exception 'Create the Stripe prices for this version first';
  end if;
  -- The item limit is read from the plans table for every subscriber. Until limits can be grandfathered too, a change of limit
  -- cannot be published while anyone is paying on an older version.
  if v.max_assets is distinct from cur.max_assets and exists (
       select 1 from public.org_billing b where b.plan_key = p_plan and b.status in ('active', 'past_due') and coalesce(b.plan_version, cur.version) < v.version) then
    raise exception 'The item limit differs from the current version and customers are paying on the current one. Keep the same limit, or migrate them first.';
  end if;
  if v_later then
    update public.plan_versions set status = 'scheduled', effective_from = p_effective_from where plan_key = p_plan and version = p_version;
    insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plan_version_scheduled', left(p_plan || ' v' || p_version || ' from ' || p_effective_from::text || ': ' || v_reason, 200));
    return 'scheduled';
  end if;
  perform public._apply_plan_version(p_plan, p_version);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'plan_version_published', left(p_plan || ' v' || p_version || ': ' || v_reason, 200));
  return 'published';
end;
$$;

-- Scheduler (service role): publish every scheduled version whose time has come. Safe to run any number of times.
create function public.plan_versions_activate_due() returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record; n integer := 0;
begin
  for r in select plan_key, version from public.plan_versions where status = 'scheduled' and effective_from <= now() order by effective_from, plan_key for update skip locked loop
    perform public._apply_plan_version(r.plan_key, r.version);
    insert into public.platform_audit_log (actor_user_id, action, detail) values ('00000000-0000-0000-0000-000000000000', 'plan_version_published', left(r.plan_key || ' v' || r.version || ': scheduled time reached', 200));
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ------------------------------------------------------------------ lookups for checkout, plan changes and the webhook (service role)
-- The Stripe prices of the plan's PUBLISHED version for this mode. Nulls mean "not created yet": the server may then fall back to its settings.
create function public.stripe_price_ids(p_plan text, p_livemode boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('version', v.version, 'setup_fee_cents', v.setup_fee_cents,
    'monthly', (select s.stripe_price_id from public.stripe_prices s where s.plan_key = v.plan_key and s.version = v.version and s.kind = 'recurring' and s.interval = 'monthly' and s.livemode = p_livemode),
    'annual',  (select s.stripe_price_id from public.stripe_prices s where s.plan_key = v.plan_key and s.version = v.version and s.kind = 'recurring' and s.interval = 'annual' and s.livemode = p_livemode),
    'setup',   (select s.stripe_price_id from public.stripe_prices s where s.plan_key = v.plan_key and s.version = v.version and s.kind = 'setup' and s.livemode = p_livemode))
  from public.plan_versions v where v.plan_key = p_plan and v.status = 'published';
$$;

-- Which of our plans (and version) a Stripe price belongs to, whatever the mode. Null for a price we did not create.
create function public.plan_for_stripe_price(p_price_id text) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('plan_key', s.plan_key, 'version', s.version) from public.stripe_prices s where s.stripe_price_id = p_price_id;
$$;

-- After a subscription event is applied: remember which version the subscription is on (only when the price is one we created).
create function public.stamp_plan_version(p_org uuid, p_price_id text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare s public.stripe_prices;
begin
  select * into s from public.stripe_prices where stripe_price_id = p_price_id;
  if s.stripe_price_id is null then return false; end if;
  update public.org_billing set plan_version = s.version, updated_at = now() where org_id = p_org and plan_key = s.plan_key and plan_version is distinct from s.version;
  return found;
end;
$$;

-- ------------------------------------------------------------------ setup fee waiver (owner decision, audited)
create function public.platform_setup_fee_waive(p_org uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); b public.org_billing;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into b from public.org_billing where org_id = p_org for update;
  if b.org_id is null then raise exception 'That customer has no billing record yet'; end if;
  if b.activated_at is not null or b.setup_fee_paid_at is not null then raise exception 'The setup fee has already been paid or the account is already active'; end if;
  if b.setup_fee_waived_at is not null then raise exception 'The setup fee is already waived'; end if;
  update public.org_billing set setup_fee_waived_at = now(), setup_fee_waived_by = v_op, setup_fee_waiver_reason = v_reason, updated_at = now() where org_id = p_org;
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'setup_fee_waived', left(p_org::text || ': ' || v_reason, 200));
end;
$$;

-- Organisations whose setup fee could still be waived (never paid, never activated, not already waived). Names only.
create function public.platform_setup_fee_candidates() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('org_id', o.id, 'org_name', o.name, 'plan_key', b.plan_key) order by o.name)
    from public.org_billing b join public.organizations o on o.id = b.org_id
    where b.activated_at is null and b.setup_fee_paid_at is null and b.setup_fee_waived_at is null and b.plan_key <> 'pilot'), '[]'::jsonb);
end;
$$;

-- The setup fee is due only for a never-activated organisation that has not had it waived.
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
  if v_pending.id is not null and v_state in ('payment_required', 'cancelled')
     and not (b.stripe_subscription_id is not null and b.last_event_at is not null and b.last_event_at >= v_pending.created_at and b.status = 'active') then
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

-- The public catalogue now also carries the setup fee (from the published version). Existing keys are unchanged.
create or replace function public.get_plan_catalogue() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'trial_days', (select int_value from public.commercial_settings where key = 'trial_days'),
    'grace_days', public._billing_grace_days(),
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'key', p.key, 'name', p.name, 'version', p.version, 'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
        'setup_fee_cents', coalesce((select v.setup_fee_cents from public.plan_versions v where v.plan_key = p.key and v.status = 'published'), 0),
        'tax_treatment', p.tax_treatment, 'active_assets_per_facility', p.max_assets, 'staff', 'unlimited',
        'features', (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'release_status', f.release_status) order by f.sort_order), '[]'::jsonb)
                     from public.plan_features pf join public.features f on f.key = pf.feature_key where pf.plan_key = p.key))
        order by p.sort_order) from public.plans p where p.is_public), '[]'::jsonb));
$$;

-- ------------------------------------------------------------------ grants
revoke all on function
  public._plan_versions_guard(), public._stripe_prices_immutable(), public._apply_plan_version(text, integer),
  public.stripe_product_for(text, text, boolean), public.record_stripe_product(text, text, text, boolean),
  public.platform_pricing_overview(), public.platform_plan_version_save(text, text, integer, integer, integer, integer, text),
  public.platform_plan_version_discard(text, integer, text), public.platform_plan_version_stripe_needs(text, integer),
  public.record_stripe_price(text, integer, text, text, text, integer, boolean),
  public.platform_plan_version_publish(text, integer, timestamptz, boolean, text), public.plan_versions_activate_due(),
  public.stripe_price_ids(text, boolean), public.plan_for_stripe_price(text), public.stamp_plan_version(uuid, text),
  public.platform_setup_fee_waive(uuid, text), public.platform_setup_fee_candidates()
  from public, anon, authenticated, service_role;
grant execute on function
  public.platform_pricing_overview(), public.platform_plan_version_save(text, text, integer, integer, integer, integer, text),
  public.platform_plan_version_discard(text, integer, text), public.platform_plan_version_stripe_needs(text, integer),
  public.platform_plan_version_publish(text, integer, timestamptz, boolean, text), public.platform_setup_fee_waive(uuid, text),
  public.platform_setup_fee_candidates()
  to authenticated;
grant execute on function
  public.stripe_product_for(text, text, boolean), public.record_stripe_product(text, text, text, boolean),
  public.record_stripe_price(text, integer, text, text, text, integer, boolean), public.plan_versions_activate_due(),
  public.stripe_price_ids(text, boolean), public.plan_for_stripe_price(text), public.stamp_plan_version(uuid, text)
  to service_role;
