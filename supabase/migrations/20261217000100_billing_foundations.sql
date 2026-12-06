-- AssetTap billing foundations (additive). No payment provider is connected yet; this is the part that must be right first.
-- Rules (D-P7, D-P9): staff collect/return/transfer/fault are NEVER touched by billing. Billing only limits GROWTH:
-- creating assets, staff, facilities and tablets. An organisation with no billing row is on the free "pilot" plan with no limits.
-- Downgrading or cancelling never deletes data. Only the owner role can see billing; only the service role can change it.


create table public.plans (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null,
  max_facilities integer check (max_facilities is null or max_facilities > 0),   -- null = unlimited
  max_assets integer check (max_assets is null or max_assets > 0),
  max_staff integer check (max_staff is null or max_staff > 0),
  max_kiosks integer check (max_kiosks is null or max_kiosks > 0),
  monthly_cents integer not null default 0 check (monthly_cents >= 0),
  annual_cents integer not null default 0 check (annual_cents >= 0),
  created_at timestamptz not null default now()
);
-- Limits and prices for the paid plans are PLACEHOLDERS until the owner decides (see docs/BILLING_ARCHITECTURE.md).
insert into public.plans (key, name, max_facilities, max_assets, max_staff, max_kiosks, monthly_cents, annual_cents) values
  ('pilot', 'Pilot (free)', null, null, null, null, 0, 0),
  ('starter', 'Starter', 1, 50, 25, 2, 0, 0),
  ('professional', 'Professional', 5, 250, 150, 10, 0, 0),
  ('business', 'Business', 25, 1000, 750, 50, 0, 0);

create table public.org_billing (
  org_id uuid primary key references public.organizations (id),
  plan_key text not null default 'pilot' references public.plans (key),
  status text not null default 'none' check (status in ('none', 'trialing', 'active', 'past_due', 'cancelled', 'suspended')),
  interval text check (interval in ('monthly', 'annual')),
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  current_period_end timestamptz,
  past_due_since timestamptz,
  last_event_at timestamptz,          -- provider timestamp of the newest event applied (out-of-order protection)
  updated_at timestamptz not null default now()
);

-- Append-only record of every provider event received. The unique event id is what makes replays harmless.
create table public.billing_events (
  id bigint generated always as identity primary key,
  provider_event_id text not null unique,
  org_id uuid references public.organizations (id),
  type text not null check (char_length(type) between 1 and 100),
  outcome text not null check (outcome in ('applied', 'ignored_old', 'ignored_unknown_org')),
  received_at timestamptz not null default now()
);

create index org_billing_plan_idx on public.org_billing (plan_key);
create index billing_events_org_idx on public.billing_events (org_id);

alter table public.plans enable row level security;
alter table public.org_billing enable row level security;
alter table public.billing_events enable row level security;
create policy plans_read on public.plans for select to authenticated using (true);
create policy org_billing_owner_read on public.org_billing for select to authenticated
  using (org_id in (select public.orgs_with_permission('manage_billing')));
-- billing_events: no policy, so no app role can read it.
revoke all on public.plans, public.org_billing, public.billing_events from public, anon, authenticated, service_role;
grant select on public.plans to authenticated;
grant select on public.org_billing to authenticated;
revoke all on sequence public.billing_events_id_seq from public, anon, authenticated, service_role;

create function public._billing_events_immutable() returns trigger language plpgsql
set search_path = public, pg_temp
as $$ begin raise exception 'billing_events is append-only'; end; $$;
create trigger billing_events_no_change before update or delete on public.billing_events
  for each row execute function public._billing_events_immutable();
create trigger billing_events_no_truncate before truncate on public.billing_events
  for each statement execute function public._billing_events_immutable();

-- How long a failed payment keeps growth open before it is restricted.
create function public._billing_grace_days() returns integer language sql immutable set search_path = public, pg_temp as $$ select 14 $$;

-- Is growth allowed for this organisation right now? Returns null when yes, or a plain-English reason when no.
create function public._billing_block_reason(p_org uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare b public.org_billing;
begin
  select * into b from public.org_billing where org_id = p_org;
  if b.org_id is null then return null; end if;
  if b.status = 'suspended' then return 'This organisation is suspended. Please contact AssetTap support.'; end if;
  if b.status = 'cancelled' then return 'The subscription has ended, so nothing new can be added. Collecting and returning equipment still works.'; end if;
  if b.status = 'past_due' and b.past_due_since is not null
     and now() > b.past_due_since + make_interval(days => public._billing_grace_days()) then
    return 'The last payment has not gone through, so nothing new can be added. Collecting and returning equipment still works.';
  end if;
  return null;
end;
$$;

-- Called by triggers on the four growth tables. Raises a friendly error when blocked or over the plan limit.
create function public._billing_enforce() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_reason text;
  p public.plans;
  v_limit integer;
  v_count bigint;
  v_what text;
begin
  v_reason := public._billing_block_reason(new.org_id);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'P0001'; end if;
  select pl.* into p from public.org_billing b join public.plans pl on pl.key = b.plan_key where b.org_id = new.org_id;
  if p.key is null then return new; end if;   -- no billing row: pilot, unlimited
  if tg_table_name = 'assets' then
    v_limit := p.max_assets; v_what := 'items';
    select count(*) into v_count from public.assets where org_id = new.org_id and status <> 'retired';
  elsif tg_table_name = 'staff' then
    v_limit := p.max_staff; v_what := 'staff';
    select count(*) into v_count from public.staff where org_id = new.org_id and active;
  elsif tg_table_name = 'facilities' then
    v_limit := p.max_facilities; v_what := 'facilities';
    select count(*) into v_count from public.facilities where org_id = new.org_id;
  else
    v_limit := p.max_kiosks; v_what := 'tablets';
    select count(*) into v_count from public.kiosks where org_id = new.org_id and revoked_at is null;
  end if;
  if v_limit is not null and v_count >= v_limit then
    raise exception 'Your % plan allows up to % %. Upgrade the plan to add more.', p.name, v_limit, v_what using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger assets_billing before insert on public.assets for each row execute function public._billing_enforce();
create trigger staff_billing before insert on public.staff for each row execute function public._billing_enforce();
create trigger facilities_billing before insert on public.facilities for each row execute function public._billing_enforce();
create trigger kiosks_billing before insert on public.kiosks for each row execute function public._billing_enforce();

-- Used by the provider webhook (service role only). Idempotent on the provider event id; older events never overwrite newer state.
create function public.apply_billing_event(
  p_event_id text, p_type text, p_org uuid, p_plan text, p_status text, p_interval text,
  p_customer text, p_subscription text, p_period_end timestamptz, p_event_created timestamptz
) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  v_outcome text;
  v_since timestamptz;
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then raise exception 'Bad event id'; end if;
  -- Serialise by event id so two deliveries of the same event cannot both apply.
  perform pg_advisory_xact_lock(hashtextextended(p_event_id, 0));
  if exists (select 1 from public.billing_events where provider_event_id = p_event_id) then return 'duplicate'; end if;
  if p_status not in ('none', 'trialing', 'active', 'past_due', 'cancelled', 'suspended') then raise exception 'Bad status'; end if;
  if not exists (select 1 from public.plans where key = p_plan) then raise exception 'Unknown plan'; end if;
  if p_org is null or not exists (select 1 from public.organizations where id = p_org) then
    insert into public.billing_events (provider_event_id, org_id, type, outcome) values (p_event_id, null, left(p_type, 100), 'ignored_unknown_org');
    return 'ignored_unknown_org';
  end if;
  select * into b from public.org_billing where org_id = p_org for update;
  if b.org_id is not null and b.last_event_at is not null and p_event_created < b.last_event_at then
    v_outcome := 'ignored_old';
  else
    v_since := case when p_status = 'past_due' then coalesce(case when b.status = 'past_due' then b.past_due_since end, p_event_created) end;
    insert into public.org_billing (org_id, plan_key, status, interval, stripe_customer_id, stripe_subscription_id, current_period_end, past_due_since, last_event_at, updated_at)
      values (p_org, p_plan, p_status, p_interval, p_customer, p_subscription, p_period_end, v_since, p_event_created, now())
      on conflict (org_id) do update set plan_key = excluded.plan_key, status = excluded.status, interval = excluded.interval,
        stripe_customer_id = coalesce(excluded.stripe_customer_id, public.org_billing.stripe_customer_id),
        stripe_subscription_id = coalesce(excluded.stripe_subscription_id, public.org_billing.stripe_subscription_id),
        current_period_end = excluded.current_period_end, past_due_since = excluded.past_due_since,
        last_event_at = excluded.last_event_at, updated_at = now();
    v_outcome := 'applied';
  end if;
  insert into public.billing_events (provider_event_id, org_id, type, outcome) values (p_event_id, p_org, left(p_type, 100), v_outcome);
  return v_outcome;
end;
$$;

-- What the owner's billing page shows: plan, status and usage against limits. Owner only.
create function public.get_billing_summary(p_org uuid) returns jsonb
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
    'blocked_reason', public._billing_block_reason(p_org),
    'limits', jsonb_build_object('facilities', p.max_facilities, 'assets', p.max_assets, 'staff', p.max_staff, 'kiosks', p.max_kiosks),
    'usage', jsonb_build_object(
      'facilities', (select count(*) from public.facilities where org_id = p_org),
      'assets', (select count(*) from public.assets where org_id = p_org and status <> 'retired'),
      'staff', (select count(*) from public.staff where org_id = p_org and active),
      'kiosks', (select count(*) from public.kiosks where org_id = p_org and revoked_at is null)));
end;
$$;

-- Any manager may ask only "is growth restricted?" so the app can show a banner. Returns the reason or null.
create function public.growth_block_reason(p_org uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if p_org not in (select public.my_orgs()) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return public._billing_block_reason(p_org);
end;
$$;

revoke all on function public._billing_events_immutable(), public._billing_grace_days(), public._billing_block_reason(uuid), public._billing_enforce(),
  public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz),
  public.get_billing_summary(uuid), public.growth_block_reason(uuid) from public, anon, authenticated, service_role;
grant execute on function public.apply_billing_event(text, text, uuid, text, text, text, text, text, timestamptz, timestamptz) to service_role;
grant execute on function public.get_billing_summary(uuid), public.growth_block_reason(uuid) to authenticated;
