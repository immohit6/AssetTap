-- AssetTap pilot MVP: core schema, row level security and privileges.
-- All timestamps are timestamptz (UTC). Display time zone comes from facilities.timezone.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.facilities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null check (char_length(name) between 1 and 120),
  timezone text not null default 'Australia/Melbourne',
  overdue_hours integer not null default 12 check (overdue_hours between 1 and 720),
  created_at timestamptz not null default now(),
  unique (id, org_id)
);

create table public.memberships (
  user_id uuid not null references auth.users (id) on delete cascade,
  org_id uuid not null references public.organizations (id),
  role text not null check (role in ('owner', 'manager')),
  created_at timestamptz not null default now(),
  primary key (user_id, org_id)
);

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  display_name text not null check (char_length(display_name) between 1 and 80),
  -- HMAC-SHA256(PIN_PEPPER, facility_id || ':' || pin), hex. Computed in the Next.js server only.
  pin_hash text not null check (pin_hash ~ '^[0-9a-f]{64}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (facility_id, pin_hash),
  unique (id, facility_id)
);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  category text not null default '' check (char_length(category) <= 60),
  short_code text not null check (short_code ~ '^[A-Z0-9]{4,12}$'),
  status text not null default 'available'
    check (status in ('available', 'checked_out', 'faulty', 'retired')),
  qr_token text not null unique check (char_length(qr_token) >= 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (facility_id, short_code),
  unique (id, facility_id)
);

create table public.kiosks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  token_hash text unique,          -- sha256 of the device token (set on enrolment)
  enrol_token_hash text unique,    -- sha256 of the one-time enrolment token, cleared on use
  enrol_expires_at timestamptz,
  enrolled_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (id, facility_id)
);

create table public.custody (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  asset_id uuid not null,
  staff_id uuid not null,
  checked_out_at timestamptz not null default now(),
  returned_at timestamptz,
  foreign key (asset_id, facility_id) references public.assets (id, facility_id),
  foreign key (staff_id, facility_id) references public.staff (id, facility_id),
  check (returned_at is null or returned_at >= checked_out_at)
);
-- Last line of defence against double checkout: one open custody row per asset.
create unique index custody_one_open_per_asset on public.custody (asset_id) where returned_at is null;
create index custody_staff_open on public.custody (staff_id) where returned_at is null;

create table public.asset_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  asset_id uuid not null,
  staff_id uuid,
  actor_user_id uuid,              -- manager who did it (no FK on purpose: the ledger must never be touched)
  kiosk_id uuid,
  type text not null check (type in (
    'created', 'updated', 'collected', 'returned', 'fault_reported',
    'fault_resolved', 'retired', 'qr_rotated')),
  note text check (note is null or char_length(note) <= 200),
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) between 8 and 128),
  response jsonb,                  -- the original result, replayed for idempotent retries
  created_at timestamptz not null default now(),
  foreign key (asset_id, facility_id) references public.assets (id, facility_id),
  foreign key (staff_id, facility_id) references public.staff (id, facility_id),
  foreign key (kiosk_id, facility_id) references public.kiosks (id, facility_id),
  unique (facility_id, idempotency_key)
);
create index asset_events_facility_time on public.asset_events (facility_id, created_at desc);
create index asset_events_asset_time on public.asset_events (asset_id, created_at desc);

create table public.pin_attempts (
  id bigint generated always as identity primary key,
  facility_id uuid not null references public.facilities (id),
  source_key text not null,
  success boolean not null,
  created_at timestamptz not null default now()
);
create index pin_attempts_source_failures on public.pin_attempts (facility_id, source_key, created_at) where not success;
create index pin_attempts_facility_failures on public.pin_attempts (facility_id, created_at) where not success;

-- ------------------------------------------------- append-only ledger

create function public.asset_events_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'asset_events is append-only' using errcode = '42501';
end;
$$;

create trigger asset_events_no_update_delete
  before update or delete on public.asset_events
  for each row execute function public.asset_events_immutable();
create trigger asset_events_no_truncate
  before truncate on public.asset_events
  for each statement execute function public.asset_events_immutable();

-- ----------------------------------------------------------- RLS

create function public.is_org_member(p_org uuid) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.memberships m
    where m.org_id = p_org and m.user_id = (select auth.uid())
  );
$$;

alter table public.organizations enable row level security;
alter table public.facilities enable row level security;
alter table public.memberships enable row level security;
alter table public.staff enable row level security;
alter table public.assets enable row level security;
alter table public.kiosks enable row level security;
alter table public.custody enable row level security;
alter table public.asset_events enable row level security;
alter table public.pin_attempts enable row level security;   -- no policies: nobody but definer functions

create policy organizations_select on public.organizations for select to authenticated
  using (public.is_org_member(id));
create policy facilities_select on public.facilities for select to authenticated
  using (public.is_org_member(org_id));
create policy memberships_select on public.memberships for select to authenticated
  using (public.is_org_member(org_id));
create policy staff_select on public.staff for select to authenticated
  using (public.is_org_member(org_id));
create policy assets_select on public.assets for select to authenticated
  using (public.is_org_member(org_id));
create policy kiosks_select on public.kiosks for select to authenticated
  using (public.is_org_member(org_id));
create policy custody_select on public.custody for select to authenticated
  using (public.is_org_member(org_id));
create policy asset_events_select on public.asset_events for select to authenticated
  using (public.is_org_member(org_id));

-- ------------------------------------------------------ privileges
-- Supabase grants broad default privileges to anon/authenticated/service_role. Remove them all,
-- then grant back only what is needed. Writes happen exclusively through SECURITY DEFINER functions.

alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated, service_role;

revoke all on all tables in schema public from public, anon, authenticated, service_role;
revoke all on all sequences in schema public from public, anon, authenticated, service_role;
revoke all on function public.is_org_member(uuid) from public, anon, authenticated, service_role;
revoke all on function public.asset_events_immutable() from public, anon, authenticated, service_role;
-- RLS policy expressions run as the calling role, so it needs EXECUTE on the membership check.
grant execute on function public.is_org_member(uuid) to authenticated;

grant select on public.organizations, public.facilities, public.memberships to authenticated;
grant select (id, org_id, facility_id, display_name, active, created_at) on public.staff to authenticated;  -- never pin_hash
grant select on public.assets, public.custody, public.asset_events to authenticated;
grant select (id, org_id, facility_id, name, enrol_expires_at, enrolled_at, revoked_at, created_at)
  on public.kiosks to authenticated;                                                                         -- never token hashes

-- ------------------------------------------------------------ views
-- security_invoker: the caller's RLS and column privileges apply.

create function public.asset_display_status(
  p_status text, p_checked_out_at timestamptz, p_overdue_hours integer, p_now timestamptz default now()
) returns text
language sql stable
as $$
  select case
    when p_status = 'checked_out'
         and p_checked_out_at is not null
         and p_now - p_checked_out_at > make_interval(hours => p_overdue_hours) then 'overdue'
    else p_status
  end;
$$;
revoke all on function public.asset_display_status(text, timestamptz, integer, timestamptz) from public, anon;
grant execute on function public.asset_display_status(text, timestamptz, integer, timestamptz) to authenticated;

create view public.asset_board with (security_invoker = true) as
select
  a.id, a.org_id, a.facility_id, a.name, a.category, a.short_code, a.status,
  public.asset_display_status(a.status, c.checked_out_at, f.overdue_hours) as display_status,
  c.staff_id as holder_id,
  s.display_name as holder_name,
  c.checked_out_at,
  to_char(c.checked_out_at at time zone f.timezone, 'DD Mon YYYY, HH24:MI') as checked_out_local,
  f.timezone,
  f.overdue_hours
from public.assets a
join public.facilities f on f.id = a.facility_id
left join public.custody c on c.asset_id = a.id and c.returned_at is null
left join public.staff s on s.id = c.staff_id;

create view public.event_log with (security_invoker = true) as
select
  e.id, e.org_id, e.facility_id, e.asset_id,
  a.name as asset_name, a.short_code,
  e.staff_id, s.display_name as staff_name,
  (e.actor_user_id is not null) as by_manager,
  k.name as kiosk_name,
  e.type, e.note, e.created_at
from public.asset_events e
join public.assets a on a.id = e.asset_id
left join public.staff s on s.id = e.staff_id
left join public.kiosks k on k.id = e.kiosk_id;

grant select on public.asset_board, public.event_log to authenticated;
