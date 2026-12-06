-- AssetTap Dock: manager-controlled phone registry, roles, allocation and reservations (vendor-independent).
-- Additive and forward-only. No hardware protocol, firmware or vendor details live here: hardware facts arrive later through the
-- service-role functions at the end (all optional, all nullable = "unknown"), and nothing here assumes a dock exists.
--
-- Principles:
--  * An asset keeps its permanent id forever. Phone number, extension, name and bay are editable attributes; history points at the id.
--  * A facility with no allocation rules behaves exactly as before: anyone signed in can collect any item.
--  * Allocation never overrides custody. Rules decide who may START holding an item; they never move or end a hold.
--  * A reservation is a short-lived claim, never a custody record. Custody is written once, by the existing collect path.
--  * Job roles (Registered Nurse, Team Leader...) are labels for allocation. They grant no manager rights: they live in their own tables.

-- ------------------------------------------------------------------ permission
insert into public.role_permissions (role, permission) values
  ('owner', 'manage_allocation'), ('org_admin', 'manage_allocation'), ('facility_manager', 'manage_allocation')
on conflict do nothing;

-- ------------------------------------------------------------------ audit actions
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived',
  'job_created', 'job_assigned', 'job_cancelled', 'client_created',
  'badge_registered', 'badge_removed', 'badge_signin_changed',
  'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted', 'guest_equipment_changed',
  'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed', 'dock_created',
  'allocation_changed', 'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed',
  'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved'));

-- ------------------------------------------------------------------ editable phone details (the asset id never changes)
alter table public.assets
  add column phone_number text check (phone_number is null or phone_number ~ '^[0-9 +()-]{3,24}$'),
  add column extension text check (extension is null or extension ~ '^[A-Za-z0-9#*-]{1,12}$'),
  add column description text check (description is null or char_length(description) <= 200),
  add column out_of_service_at timestamptz,
  add column out_of_service_reason text check (out_of_service_reason is null or char_length(out_of_service_reason) <= 200);
-- One live extension per facility. Retired handsets keep theirs for history, and a replacement may reuse it.
create unique index assets_live_extension on public.assets (facility_id, lower(extension)) where extension is not null and status <> 'retired';

alter table public.facilities
  add column reservation_seconds integer not null default 30 check (reservation_seconds between 10 and 300),
  add column manual_phone_selection boolean not null default false,
  add column return_reminder_minutes integer not null default 30 check (return_reminder_minutes between 0 and 240),
  add column require_hardware_ready boolean not null default false,
  add column min_battery_pct integer check (min_battery_pct is null or min_battery_pct between 1 and 100);

-- ------------------------------------------------------------------ job roles (labels for allocation: no privileges)
create table public.job_roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  key text not null check (key ~ '^[a-z0-9_]{2,60}$'),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  kind text not null check (kind in ('professional', 'operational')),
  grp text not null check (char_length(btrim(grp)) between 1 and 60),
  sort integer not null default 100,
  active boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, key),
  unique (id, org_id)
);
alter table public.job_roles enable row level security;
revoke all on public.job_roles from public, anon, authenticated, service_role;

-- A person's roles. "primary" = their professional designation; "acting" = an operational responsibility a manager has authorised
-- for now (for example a Registered Nurse working as Team Leader), optionally with an end time.
create table public.staff_job_roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  staff_id uuid not null references public.staff (id),
  role_id uuid not null,
  assignment text not null check (assignment in ('primary', 'acting')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  assigned_by uuid,
  assigned_by_email text,
  reason text check (reason is null or char_length(reason) <= 200),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (role_id, org_id) references public.job_roles (id, org_id),
  check (ends_at is null or ends_at > starts_at)
);
create unique index staff_job_roles_live on public.staff_job_roles (staff_id, role_id, assignment) where revoked_at is null;
create index staff_job_roles_staff on public.staff_job_roles (staff_id) where revoked_at is null;
create index staff_job_roles_role_fk on public.staff_job_roles (role_id, org_id);
alter table public.staff_job_roles enable row level security;
revoke all on public.staff_job_roles from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ pools and allocation rules
create table public.allocation_pools (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  is_open boolean not null default false,           -- true = a general pool, any signed-in person
  fallback_pool_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (id, facility_id)
);
create unique index allocation_pools_name on public.allocation_pools (facility_id, lower(name)) where active;
create index allocation_pools_facility_fk on public.allocation_pools (facility_id, org_id);
alter table public.allocation_pools add constraint allocation_pools_fallback_fk foreign key (fallback_pool_id, facility_id) references public.allocation_pools (id, facility_id);
create index allocation_pools_fallback on public.allocation_pools (fallback_pool_id, facility_id);
alter table public.allocation_pools enable row level security;
revoke all on public.allocation_pools from public, anon, authenticated, service_role;

create table public.pool_roles (
  pool_id uuid not null references public.allocation_pools (id),
  role_id uuid not null references public.job_roles (id),
  primary key (pool_id, role_id)
);
create index pool_roles_role on public.pool_roles (role_id);
alter table public.pool_roles enable row level security;
revoke all on public.pool_roles from public, anon, authenticated, service_role;

-- No row for an asset = unmanaged (anyone may collect it, as before).
--   dedicated  = only the listed roles / people; auto-allocated to them; optional approved fallback pool when it is not available
--   restricted = only the listed roles / people, and never auto-allocated (they must scan it)
--   pool       = part of a shared pool; eligibility is the pool's
create table public.asset_allocations (
  asset_id uuid primary key references public.assets (id),
  org_id uuid not null,
  facility_id uuid not null,
  mode text not null check (mode in ('dedicated', 'restricted', 'pool')),
  pool_id uuid,
  fallback_pool_id uuid,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  foreign key (pool_id, facility_id) references public.allocation_pools (id, facility_id),
  foreign key (fallback_pool_id, facility_id) references public.allocation_pools (id, facility_id),
  check ((mode = 'pool') = (pool_id is not null)),
  check (mode = 'dedicated' or fallback_pool_id is null)
);
create index asset_allocations_pool on public.asset_allocations (pool_id, facility_id);
create index asset_allocations_fallback on public.asset_allocations (fallback_pool_id, facility_id);
create index asset_allocations_facility_fk on public.asset_allocations (facility_id, org_id);
alter table public.asset_allocations enable row level security;
revoke all on public.asset_allocations from public, anon, authenticated, service_role;

create table public.allocation_subjects (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets (id),
  role_id uuid references public.job_roles (id),
  staff_id uuid references public.staff (id),
  check ((role_id is null) <> (staff_id is null))
);
create unique index allocation_subjects_role on public.allocation_subjects (asset_id, role_id) where role_id is not null;
create unique index allocation_subjects_staff on public.allocation_subjects (asset_id, staff_id) where staff_id is not null;
create index allocation_subjects_role_fk on public.allocation_subjects (role_id) where role_id is not null;
create index allocation_subjects_staff_fk on public.allocation_subjects (staff_id) where staff_id is not null;
alter table public.allocation_subjects enable row level security;
revoke all on public.allocation_subjects from public, anon, authenticated, service_role;

-- Temporary manager-authorised assignment: while it lasts the item is for that person only.
create table public.allocation_temp (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  asset_id uuid not null references public.assets (id),
  staff_id uuid not null references public.staff (id),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  reason text check (reason is null or char_length(reason) <= 200),
  created_by uuid,
  created_by_email text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  check (ends_at > starts_at and ends_at <= starts_at + interval '31 days')
);
create index allocation_temp_asset on public.allocation_temp (asset_id) where revoked_at is null;
create index allocation_temp_staff on public.allocation_temp (staff_id) where revoked_at is null;
create index allocation_temp_facility_fk on public.allocation_temp (facility_id, org_id);
alter table public.allocation_temp enable row level security;
revoke all on public.allocation_temp from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ docks and bays (generic: a numbered, lockable slot per asset)
create table public.docks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  bay_capacity integer not null check (bay_capacity between 1 and 48),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (id, facility_id)
);
create unique index docks_name on public.docks (facility_id, lower(name)) where active;
create index docks_facility_fk on public.docks (facility_id, org_id);
alter table public.docks enable row level security;
revoke all on public.docks from public, anon, authenticated, service_role;

create table public.dock_bays (
  dock_id uuid not null references public.docks (id),
  bay_no integer not null check (bay_no between 1 and 48),
  asset_id uuid unique references public.assets (id),    -- one asset, one bay; one bay, one asset (primary key)
  primary key (dock_id, bay_no)
);
alter table public.dock_bays enable row level security;
revoke all on public.dock_bays from public, anon, authenticated, service_role;

-- What the hardware says, when it says anything. null = unknown, and unknown is never treated as a fault.
create table public.asset_hardware_state (
  asset_id uuid primary key references public.assets (id),
  present boolean, compartment_available boolean, door_closed boolean, lock_ok boolean, dock_online boolean,
  battery_pct integer check (battery_pct is null or battery_pct between 0 and 100),
  hardware_fault boolean,
  reported_at timestamptz not null default now()
);
alter table public.asset_hardware_state enable row level security;
revoke all on public.asset_hardware_state from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ reservations and the event ledger
create table public.equipment_reservations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  staff_id uuid not null references public.staff (id),
  asset_id uuid not null references public.assets (id),
  policy text not null check (policy in ('temporary', 'dedicated_staff', 'dedicated_role', 'shared_pool', 'general_pool', 'fallback_pool', 'manual_selection')),
  pool_id uuid references public.allocation_pools (id),
  kiosk_id uuid references public.kiosks (id),
  status text not null default 'reserved' check (status in ('reserved', 'consumed', 'cancelled', 'expired', 'needs_reconciliation', 'reconciled')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 80),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  closed_at timestamptz,
  close_reason text check (close_reason is null or char_length(close_reason) <= 200),
  closed_by uuid,
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  check (expires_at > created_at),
  unique (staff_id, idempotency_key)
);
-- The two promises that matter: one live claim per item, and one per person.
create unique index equipment_reservations_one_per_asset on public.equipment_reservations (asset_id) where status in ('reserved', 'needs_reconciliation');
create unique index equipment_reservations_one_per_staff on public.equipment_reservations (staff_id) where status in ('reserved', 'needs_reconciliation');
create index equipment_reservations_facility on public.equipment_reservations (facility_id, created_at desc);
create index equipment_reservations_facility_fk on public.equipment_reservations (facility_id, org_id);
create index equipment_reservations_pool on public.equipment_reservations (pool_id) where pool_id is not null;
create index equipment_reservations_kiosk on public.equipment_reservations (kiosk_id) where kiosk_id is not null;
alter table public.equipment_reservations enable row level security;
revoke all on public.equipment_reservations from public, anon, authenticated, service_role;

-- Append-only story of every request: requested, allocated, reserved, unlock authorised, unlocked, removed, custody recorded, relocked...
create table public.dock_events (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  facility_id uuid not null,
  reservation_id uuid references public.equipment_reservations (id),
  asset_id uuid references public.assets (id),
  staff_id uuid references public.staff (id),
  type text not null check (type in (
    'requested', 'allocated', 'reserved', 'unlock_authorised', 'unlocked', 'removed', 'custody_recorded', 'relocked',
    'reservation_cancelled', 'reservation_expired', 'needs_reconciliation', 'reconciliation_resolved', 'no_phone_available',
    'return_started', 'return_unlocked', 'return_presence', 'return_verified', 'return_recorded', 'wrong_item', 'exit_check')),
  source text not null check (source in ('staff', 'device', 'manager', 'system')),
  device_ref text check (device_ref is null or char_length(device_ref) <= 60),
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index dock_events_facility on public.dock_events (facility_id, at desc);
create index dock_events_reservation on public.dock_events (reservation_id) where reservation_id is not null;
create index dock_events_asset on public.dock_events (asset_id) where asset_id is not null;
create index dock_events_staff on public.dock_events (staff_id) where staff_id is not null;
alter table public.dock_events enable row level security;
revoke all on public.dock_events from public, anon, authenticated, service_role;

create function public._dock_events_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  raise exception 'The dock event history cannot be changed or deleted';
end;
$$;
create trigger dock_events_no_update before update or delete on public.dock_events for each row execute function public._dock_events_guard();
create trigger dock_events_no_truncate before truncate on public.dock_events for each statement execute function public._dock_events_guard();

-- Reservations can change status but never identity.
create function public._reservation_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
    raise exception 'Reservations cannot be deleted';
  end if;
  if (to_jsonb(new) - 'status' - 'closed_at' - 'close_reason' - 'closed_by') is distinct from (to_jsonb(old) - 'status' - 'closed_at' - 'close_reason' - 'closed_by') then
    raise exception 'Only the status of a reservation can change';
  end if;
  return new;
end;
$$;
create trigger equipment_reservations_guard before update or delete on public.equipment_reservations for each row execute function public._reservation_guard();
create trigger equipment_reservations_no_truncate before truncate on public.equipment_reservations for each statement execute function public._reservation_guard();

-- ------------------------------------------------------------------ the pre-loaded aged care role catalogue
-- Installed for an organisation the first time its roles are listed; idempotent. Managers can rename, switch off or add their own.
create function public._install_job_roles(p_org uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.job_roles (org_id, key, label, kind, grp, sort, is_default)
  select p_org, v.key, v.label, v.kind, v.grp, v.sort, true
    from (values
      ('registered_nurse', 'Registered Nurse (RN)', 'professional', 'Nursing', 10),
      ('enrolled_nurse', 'Enrolled Nurse (EN)', 'professional', 'Nursing', 20),
      ('nurse_practitioner', 'Nurse Practitioner', 'professional', 'Nursing', 30),
      ('clinical_nurse_specialist', 'Clinical Nurse Specialist / Consultant', 'professional', 'Nursing', 40),
      ('pca', 'Personal Care Assistant (PCA)', 'professional', 'Personal care', 110),
      ('ain', 'Assistant in Nursing (AIN)', 'professional', 'Personal care', 120),
      ('care_worker', 'Care Worker / Care Service Employee', 'professional', 'Personal care', 130),
      ('medication_competent_carer', 'Medication-competent Care Worker', 'professional', 'Personal care', 140),
      ('student', 'Student / Trainee (supervised)', 'professional', 'Personal care', 150),
      ('team_leader', 'Team Leader', 'operational', 'Leadership and coordination', 210),
      ('nurse_in_charge', 'Nurse in Charge / Shift Coordinator', 'operational', 'Leadership and coordination', 220),
      ('clinical_care_coordinator', 'Clinical Care Coordinator', 'operational', 'Leadership and coordination', 230),
      ('care_manager', 'Care Manager / Director of Nursing', 'operational', 'Leadership and coordination', 240),
      ('residential_manager', 'Residential / General Manager', 'operational', 'Leadership and coordination', 250),
      ('quality_compliance_officer', 'Quality and Compliance Officer', 'operational', 'Leadership and coordination', 260),
      ('infection_control_lead', 'Infection Prevention and Control Lead', 'operational', 'Leadership and coordination', 270),
      ('physiotherapist', 'Physiotherapist', 'professional', 'Allied health', 310),
      ('occupational_therapist', 'Occupational Therapist', 'professional', 'Allied health', 320),
      ('speech_pathologist', 'Speech Pathologist', 'professional', 'Allied health', 330),
      ('dietitian', 'Dietitian', 'professional', 'Allied health', 340),
      ('podiatrist', 'Podiatrist', 'professional', 'Allied health', 350),
      ('lifestyle_coordinator', 'Lifestyle / Activities Coordinator', 'professional', 'Lifestyle and wellbeing', 410),
      ('diversional_therapist', 'Diversional Therapist', 'professional', 'Lifestyle and wellbeing', 420),
      ('pastoral_care', 'Pastoral Care Worker', 'professional', 'Lifestyle and wellbeing', 430),
      ('chef_cook', 'Chef / Cook', 'professional', 'Hospitality and support', 510),
      ('kitchen_hand', 'Kitchen Hand / Food Services', 'professional', 'Hospitality and support', 520),
      ('cleaner', 'Cleaner / Environmental Services', 'professional', 'Hospitality and support', 530),
      ('laundry', 'Laundry', 'professional', 'Hospitality and support', 540),
      ('maintenance_officer', 'Maintenance Officer', 'professional', 'Hospitality and support', 550),
      ('driver', 'Driver / Transport', 'professional', 'Hospitality and support', 560),
      ('admin_reception', 'Administration / Reception', 'professional', 'Hospitality and support', 570),
      ('after_hours_coordinator', 'After-hours Coordinator', 'operational', 'Shift responsibilities', 610),
      ('on_call_manager', 'On-call Manager', 'operational', 'Shift responsibilities', 620),
      ('fire_warden', 'Fire / Emergency Warden', 'operational', 'Shift responsibilities', 630),
      ('first_aid_officer', 'First Aid Officer', 'operational', 'Shift responsibilities', 640)
    ) as v(key, label, kind, grp, sort)
  on conflict (org_id, key) do nothing;
$$;

-- ------------------------------------------------------------------ eligibility rules (one place)
-- The roles this person holds right now (primary designation plus any acting responsibility that has started and not ended).
create function public._staff_roles_now(p_staff uuid, p_now timestamptz) returns table (role_id uuid, assignment text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.role_id, r.assignment from public.staff_job_roles r join public.job_roles jr on jr.id = r.role_id
   where r.staff_id = p_staff and r.revoked_at is null and jr.active and r.starts_at <= p_now and (r.ends_at is null or p_now < r.ends_at);
$$;

create function public._temp_holder(p_asset uuid, p_now timestamptz) returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.staff_id from public.allocation_temp t
   where t.asset_id = p_asset and t.revoked_at is null and t.starts_at <= p_now and p_now < t.ends_at
   order by t.created_at desc limit 1;
$$;

-- A live claim: reserved and not yet expired, or waiting for a manager to reconcile. Expiry is judged by the clock, never by a job.
create function public._live_reservation(p_asset uuid, p_now timestamptz) returns public.equipment_reservations
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.* from public.equipment_reservations r
   where r.asset_id = p_asset and (r.status = 'needs_reconciliation' or (r.status = 'reserved' and r.expires_at > p_now))
   limit 1;
$$;

-- Does the allocation configuration let this person take this item? 'ok' or 'not_allocated'. No configuration = ok (unchanged behaviour).
create function public._allocation_decision(p_staff uuid, p_asset uuid, p_now timestamptz) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  a public.asset_allocations;
  t uuid := public._temp_holder(p_asset, p_now);
begin
  if t is not null then return case when t = p_staff then 'ok' else 'not_allocated' end; end if;
  select * into a from public.asset_allocations where asset_id = p_asset;
  if a.asset_id is null then return 'ok'; end if;
  if a.mode in ('dedicated', 'restricted') then
    if exists (select 1 from public.allocation_subjects s where s.asset_id = p_asset
                and (s.staff_id = p_staff or s.role_id in (select role_id from public._staff_roles_now(p_staff, p_now)))) then return 'ok'; end if;
    return 'not_allocated';
  end if;
  if not exists (select 1 from public.allocation_pools p where p.id = a.pool_id and p.active) then return 'not_allocated'; end if;
  if exists (select 1 from public.allocation_pools p where p.id = a.pool_id and p.is_open) then return 'ok'; end if;
  if exists (select 1 from public.pool_roles pr where pr.pool_id = a.pool_id and pr.role_id in (select role_id from public._staff_roles_now(p_staff, p_now))) then return 'ok'; end if;
  return 'not_allocated';
end;
$$;

-- Hardware facts, when there are any. Unknown (null) is never a fault; "false" on a thing that must be true is.
create function public._hardware_ok(p_asset uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  h public.asset_hardware_state;
  f public.facilities;
  has_bay boolean := exists (select 1 from public.dock_bays b where b.asset_id = p_asset);
begin
  select * into f from public.facilities where id = (select facility_id from public.assets where id = p_asset);
  select * into h from public.asset_hardware_state where asset_id = p_asset;
  if h.asset_id is null then return not (f.require_hardware_ready and has_bay); end if;
  if h.hardware_fault is true or h.present is false or h.compartment_available is false or h.door_closed is false
     or h.lock_ok is false or h.dock_online is false then return false; end if;
  if f.min_battery_pct is not null and h.battery_pct is not null and h.battery_pct < f.min_battery_pct then return false; end if;
  if f.require_hardware_ready and has_bay and (h.present is not true or h.lock_ok is not true or h.dock_online is not true) then return false; end if;
  return true;
end;
$$;

-- Can this item be handed out automatically right now? Not held, not faulty/missing/retired/out of service, not blocked by an overdue
-- inspection, not claimed by anyone, hardware (if reported) fine, and this person is allowed to hold it.
create function public._asset_allocatable(p_asset uuid, p_staff uuid, p_now timestamptz) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare a public.assets;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null or a.status <> 'available' or a.out_of_service_at is not null then return false; end if;
  if public._inspection_blocked(a.id, p_now) then return false; end if;
  if (public._live_reservation(a.id, p_now)).id is not null then return false; end if;
  if not public._hardware_ok(a.id) then return false; end if;
  if not public._staff_may_handle(p_staff, a.id, p_now) then return false; end if;
  return true;
end;
$$;

-- ------------------------------------------------------------------ choosing a phone
-- Phones dedicated to this person (tier 2) or to a role they hold now (acting 3, professional 4), with each one's approved fallback pool.
create function public._dock_candidates(p_staff uuid, p_now timestamptz)
returns table (asset_id uuid, tier integer, policy text, fb uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select al.asset_id, 2, 'dedicated_staff'::text, al.fallback_pool_id
    from public.asset_allocations al join public.allocation_subjects sub on sub.asset_id = al.asset_id
    join public.staff s on s.id = p_staff
   where al.mode = 'dedicated' and al.facility_id = s.facility_id and sub.staff_id = p_staff
  union
  select al.asset_id, case when rn.assignment = 'acting' then 3 else 4 end, 'dedicated_role'::text, al.fallback_pool_id
    from public.asset_allocations al join public.allocation_subjects sub on sub.asset_id = al.asset_id
    join public.staff s on s.id = p_staff
    join public._staff_roles_now(p_staff, p_now) rn on rn.role_id = sub.role_id
   where al.mode = 'dedicated' and al.facility_id = s.facility_id;
$$;


-- Order: a temporary assignment, then a phone dedicated to this person, then one dedicated to a role they hold now (acting responsibility
-- before professional designation). If dedicated phones exist for them but none is free, only an explicitly approved fallback pool is used;
-- otherwise they are told to ask a manager. Only people with no dedicated phone use shared pools (role pools first, then general pools),
-- picked at random. A phone dedicated or restricted to someone else is never offered. Caller holds the facility lock.
create function public._allocate_phone(p_staff uuid, p_now timestamptz)
returns table (asset_id uuid, policy text, pool_id uuid, fail_code text)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  r record;
  v_has_dedicated boolean;
  v_eligible boolean := false;
begin
  select * into s from public.staff where id = p_staff;

  -- 1. temporary assignment
  for r in select t.asset_id from public.allocation_temp t join public.assets a on a.id = t.asset_id
            where t.staff_id = p_staff and t.revoked_at is null and t.starts_at <= p_now and p_now < t.ends_at and a.facility_id = s.facility_id
            order by t.created_at loop
    v_eligible := true;
    perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
    if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
      return query select r.asset_id, 'temporary'::text, null::uuid, null::text; return;
    end if;
  end loop;

  -- 2-4. dedicated to this person, then to a role they hold
  select exists (select 1 from public._dock_candidates(p_staff, p_now)) into v_has_dedicated;

  if v_has_dedicated then
    for r in select c.asset_id, c.policy from public._dock_candidates(p_staff, p_now) c join public.assets a on a.id = c.asset_id order by c.tier, a.name loop
      perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
      if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
        return query select r.asset_id, r.policy, null::uuid, null::text; return;
      end if;
    end loop;
    -- dedicated phone not available: an explicitly approved fallback pool, picked at random
    for r in select a2.id as asset_id, p.id as pool_id
               from public._dock_candidates(p_staff, p_now) c join public.allocation_pools p on p.id = c.fb and p.active
               join public.asset_allocations al2 on al2.pool_id = p.id and al2.mode = 'pool'
               join public.assets a2 on a2.id = al2.asset_id
              order by random() loop
      perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
      if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
        return query select r.asset_id, 'fallback_pool'::text, r.pool_id, null::text; return;
      end if;
    end loop;
    return query select null::uuid, null::text, null::uuid, 'dedicated_unavailable'::text; return;
  end if;

  -- 5-6. shared pools: pools for a role they hold, then general pools; random within
  for r in select al.asset_id, p.id as pool_id, p.is_open
             from public.asset_allocations al join public.allocation_pools p on p.id = al.pool_id and p.active
            where al.mode = 'pool' and al.facility_id = s.facility_id
              and (p.is_open or exists (select 1 from public.pool_roles pr where pr.pool_id = p.id
                                         and pr.role_id in (select rn.role_id from public._staff_roles_now(p_staff, p_now) rn)))
            order by p.is_open, random() loop
    v_eligible := true;
    perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
    if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
      return query select r.asset_id, case when r.is_open then 'general_pool' else 'shared_pool' end, r.pool_id, null::text; return;
    end if;
  end loop;
  return query select null::uuid, null::text, null::uuid, case when v_eligible then 'no_phone_available' else 'not_configured' end;
end;
$$;

-- ------------------------------------------------------------------ the collection gate (data-layer backstop)
-- Every new custody row, whoever writes it: out-of-service items, items set aside for someone else, and items claimed by another
-- person's reservation are refused. A person's own reservation is consumed here, exactly once, when they truly take the item.
create function public._custody_dock_gate() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  r public.equipment_reservations;
  v_now timestamptz := clock_timestamp();
begin
  select * into a from public.assets where id = new.asset_id;
  if a.out_of_service_at is not null then
    raise exception 'This item has been taken out of service' using errcode = 'P0001', hint = 'out_of_service';
  end if;
  if public._allocation_decision(new.staff_id, new.asset_id, v_now) <> 'ok' then
    raise exception 'This item is set aside for someone else' using errcode = 'P0001', hint = 'not_allocated';
  end if;
  r := public._live_reservation(new.asset_id, v_now);
  if r.id is not null and r.staff_id <> new.staff_id then
    raise exception 'This item has been reserved for a colleague' using errcode = 'P0001', hint = 'reserved_for_other';
  end if;
  -- their own claim on this item is used up; any other claim of theirs is released (they took something else)
  update public.equipment_reservations q set status = 'consumed', closed_at = v_now, close_reason = 'collected'
   where q.staff_id = new.staff_id and q.asset_id = new.asset_id and q.status in ('reserved', 'needs_reconciliation');
  if found then
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source)
      select q.org_id, q.facility_id, q.id, q.asset_id, q.staff_id, 'custody_recorded', 'system'
        from public.equipment_reservations q where q.staff_id = new.staff_id and q.asset_id = new.asset_id and q.status = 'consumed' and q.closed_at = v_now;
  end if;
  update public.equipment_reservations q set status = 'cancelled', closed_at = v_now, close_reason = 'collected another item'
   where q.staff_id = new.staff_id and q.asset_id <> new.asset_id and q.status = 'reserved';
  return new;
end;
$$;
create trigger custody_dock_gate before insert on public.custody for each row execute function public._custody_dock_gate();

-- ------------------------------------------------------------------ helpers for responses
create function public._bay_json(p_asset uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('dock_id', d.id, 'dock', d.name, 'bay_no', b.bay_no)
    from public.dock_bays b join public.docks d on d.id = b.dock_id where b.asset_id = p_asset;
$$;

create function public._reservation_json(r public.equipment_reservations, p_now timestamptz, p_existing boolean default false) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'ok', true, 'reservation_id', r.id, 'status', r.status, 'policy', r.policy, 'existing', p_existing,
    'expires_at', r.expires_at, 'seconds_left', greatest(0, floor(extract(epoch from (r.expires_at - p_now)))::int),
    'asset', jsonb_build_object('id', a.id, 'name', a.name, 'short_code', a.short_code, 'extension', a.extension, 'phone_number', a.phone_number),
    'bay', public._bay_json(a.id))
  from public.assets a where a.id = r.asset_id;
$$;

-- Marks abandoned claims as expired (only claims past their time; never touches a claim awaiting reconciliation).
create function public._expire_reservations(p_facility uuid, p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  with x as (
    update public.equipment_reservations q set status = 'expired', closed_at = p_now, close_reason = 'not collected in time'
     where q.facility_id = p_facility and q.status = 'reserved' and q.expires_at <= p_now
       and not exists (select 1 from public.dock_events e where e.reservation_id = q.id and e.type = 'removed')   -- physically removed: never auto-expire
    returning q.*)
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source)
    select org_id, facility_id, id, asset_id, staff_id, 'reservation_expired', 'system' from x;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- When a denied collect means this person's claim on that item is no longer valid (their role changed), the claim is released.
create function public._dock_drop_invalid(p_ref text, p_qr text, p_asset uuid, p_kiosk uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_asset uuid;
begin
  select a.id into v_asset from public.assets a where a.id = p_asset or (p_qr is not null and a.qr_token = p_qr) limit 1;
  if v_asset is null then return; end if;
  with x as (
    update public.equipment_reservations q set status = 'cancelled', closed_at = clock_timestamp(), close_reason = 'permissions changed'
     where q.status = 'reserved' and q.asset_id = v_asset
       and q.staff_id in (select s.id from public.staff s join public.people pe on pe.id = s.person_id where lower(pe.employee_ref) = lower(btrim(coalesce(p_ref, ''))))
    returning q.*)
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, detail)
    select org_id, facility_id, id, asset_id, staff_id, 'reservation_cancelled', 'system', jsonb_build_object('reason', 'permissions changed') from x;
end;
$$;

-- Return reminders: items this person holds that are overdue or due within the facility's reminder window. Added to every sign-in lookup.
create function public._dock_decorate_lookup(p_result jsonb, p_ref text, p_qr text, p_kiosk uuid, p_asset uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fac uuid;
  v_staff uuid;
  v_win integer;
  v_out jsonb;
  v_now timestamptz := clock_timestamp();
begin
  select coalesce((select k.facility_id from public.kiosks k where k.id = p_kiosk), (select a.facility_id from public.assets a where a.qr_token = p_qr or a.id = p_asset limit 1)) into v_fac;
  if v_fac is null then return p_result; end if;
  select s.id into v_staff from public.staff s join public.people pe on pe.id = s.person_id
   where s.facility_id = v_fac and lower(pe.employee_ref) = lower(btrim(coalesce(p_ref, ''))) and s.active limit 1;
  select f.return_reminder_minutes into v_win from public.facilities f where f.id = v_fac;
  select coalesce(jsonb_agg(jsonb_build_object('asset_id', a.id, 'name', a.name, 'short_code', a.short_code, 'due_at', c.due_at,
           'minutes_left', floor(extract(epoch from (c.due_at - v_now)) / 60)::int,
           'state', case when c.due_at < v_now then 'overdue' else 'due_soon' end, 'bay', public._bay_json(a.id)) order by c.due_at), '[]'::jsonb)
    into v_out
    from public.custody c join public.assets a on a.id = c.asset_id
   where c.staff_id = v_staff and c.returned_at is null and c.due_at is not null
     and (c.due_at < v_now or (v_win > 0 and c.due_at <= v_now + make_interval(mins => v_win)));
  return p_result || jsonb_build_object('reminders', v_out,
    'allocation_enabled', exists (select 1 from public.asset_allocations al where al.facility_id = v_fac),
    'reservation', (select public._reservation_json(r, v_now, true) from public.equipment_reservations r
                     where r.staff_id = v_staff and r.status = 'reserved' and r.expires_at > v_now));
end;
$$;

-- ------------------------------------------------------------------ staff actions that are not plain collect/return
-- reserve_phone, cancel_reservation, begin_return, smart_exit. Signing in goes through the same door as every other action (so wrong
-- PINs are counted and rate limited, guests' access rules apply, and nothing here can be used without a PIN and an enrolled tablet).
create function public._dock_action(
  p_action text, p_ref text, p_hash text, p_idem text, p_source text, p_kiosk uuid, p_asset uuid
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v jsonb;
  k public.kiosks;
  f public.facilities;
  s public.staff;
  r public.equipment_reservations;
  v_asset uuid;
  v_fail text;
  a public.assets;
  v_now timestamptz;
  v_policy text;
  v_pool uuid;
  v_held jsonb;
begin
  if p_kiosk is null then return public._fail('bad_request', 'Please use the tablet for this.'); end if;
  v := public._perform_asset_action_core('lookup', p_ref, p_hash, p_idem, p_source, null, p_kiosk, null, null, null);
  if not coalesce((v->>'ok')::boolean, false) then return v; end if;
  select * into k from public.kiosks where id = p_kiosk;
  select * into f from public.facilities where id = k.facility_id;
  select s2.* into s from public.staff s2 join public.people pe on pe.id = s2.person_id
   where s2.facility_id = f.id and s2.active and lower(pe.employee_ref) = lower(btrim(coalesce(p_ref, ''))) limit 1;
  if s.id is null then return public._fail('invalid_pin', 'That ID or PIN didn''t work. Check both and try again.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || f.id::text, 0));
  v_now := clock_timestamp();
  perform public._expire_reservations(f.id, v_now);

  if p_action = 'begin_return' or p_action = 'smart_exit' then
    select coalesce(jsonb_agg(jsonb_build_object('asset_id', a2.id, 'name', a2.name, 'short_code', a2.short_code, 'extension', a2.extension,
             'due_at', c.due_at, 'minutes_left', case when c.due_at is null then null else floor(extract(epoch from (c.due_at - v_now)) / 60)::int end,
             'state', case when c.due_at is not null and c.due_at < v_now then 'overdue' else 'ok' end, 'bay', public._bay_json(a2.id)) order by c.checked_out_at), '[]'::jsonb)
      into v_held from public.custody c join public.assets a2 on a2.id = c.asset_id where c.staff_id = s.id and c.returned_at is null;
    insert into public.dock_events (org_id, facility_id, staff_id, type, source, detail)
      values (f.org_id, f.id, s.id, case when p_action = 'smart_exit' then 'exit_check' else 'return_started' end, 'staff',
              jsonb_build_object('holding', jsonb_array_length(v_held)));
    if p_action = 'smart_exit' then
      update public.equipment_reservations q set status = 'cancelled', closed_at = v_now, close_reason = 'left without collecting'
       where q.staff_id = s.id and q.status = 'reserved';
    end if;
    return jsonb_build_object('ok', true, 'holding', v_held, 'holding_count', jsonb_array_length(v_held),
      'message', case when jsonb_array_length(v_held) = 0 then 'You are not holding any equipment. Safe travels.'
                      else 'You still have equipment. Please return it before you leave.' end);
  end if;

  if p_action = 'cancel_reservation' then
    update public.equipment_reservations q set status = 'cancelled', closed_at = v_now, close_reason = 'cancelled by staff'
     where q.staff_id = s.id and q.status = 'reserved' returning q.* into r;
    if r.id is null then return public._fail('no_reservation', 'You don''t have a phone reserved.'); end if;
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source)
      values (r.org_id, r.facility_id, r.id, r.asset_id, s.id, 'reservation_cancelled', 'staff');
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;

  -- reserve_phone
  if public._access_blocks_new_work(s.id, v_now) then
    return public._fail('access_ended', 'Your access has ended, so you can only return equipment you are holding. Ask a manager if you need more time.');
  end if;
  select * into r from public.equipment_reservations q where q.staff_id = s.id and q.idempotency_key = p_idem;
  if r.id is not null then
    if r.status = 'reserved' and r.expires_at > v_now then return public._reservation_json(r, v_now, true); end if;
    if r.status = 'consumed' then return public._reservation_json(r, v_now, true); end if;
    return public._fail('reservation_ended', 'That request has ended. Please ask for your phone again.');
  end if;
  select * into r from public.equipment_reservations q where q.staff_id = s.id and q.status in ('reserved', 'needs_reconciliation');
  if r.id is not null then
    if r.status = 'needs_reconciliation' then return public._fail('needs_reconciliation', 'Your last phone request needs a manager to check it. Please see your manager.'); end if;
    return public._reservation_json(r, v_now, true);
  end if;
  if exists (select 1 from public.custody c join public.asset_allocations al on al.asset_id = c.asset_id where c.staff_id = s.id and c.returned_at is null) then
    return public._fail('already_holding', 'You already have a phone. Please return it first.');
  end if;

  insert into public.dock_events (org_id, facility_id, staff_id, type, source) values (f.org_id, f.id, s.id, 'requested', 'staff');

  if p_asset is not null then
    if not f.manual_phone_selection then return public._fail('manual_selection_off', 'Your phone is chosen for you. Just ask for a phone.'); end if;
    select * into a from public.assets x where x.id = p_asset and x.facility_id = f.id for update;
    if a.id is null then return public._fail('bad_request', 'Item not found.'); end if;
    if public._allocation_decision(s.id, a.id, v_now) <> 'ok' then return public._fail('not_allocated', 'That phone is set aside for someone else.'); end if;
    if not public._asset_allocatable(a.id, s.id, v_now) then return public._fail('not_available', 'That phone isn''t available right now.'); end if;
    v_asset := a.id; v_policy := 'manual_selection'; v_pool := null;
  else
    select x.asset_id, x.policy, x.pool_id, x.fail_code into v_asset, v_policy, v_pool, v_fail from public._allocate_phone(s.id, v_now) x;
    if v_fail is not null then
      insert into public.dock_events (org_id, facility_id, staff_id, type, source, detail)
        values (f.org_id, f.id, s.id, 'no_phone_available', 'system', jsonb_build_object('reason', v_fail));
      return public._fail(v_fail, case v_fail
        when 'dedicated_unavailable' then 'Your phone isn''t available right now. Please contact your manager.'
        when 'not_configured' then 'No phone has been set up for your role yet. Please ask your manager.'
        else 'No phone is free right now. Please wait a moment or ask your manager.' end);
    end if;
  end if;

  begin
    insert into public.equipment_reservations (org_id, facility_id, staff_id, asset_id, policy, pool_id, kiosk_id, idempotency_key, created_at, expires_at)
      values (f.org_id, f.id, s.id, v_asset, v_policy, v_pool, k.id, p_idem, v_now, v_now + make_interval(secs => f.reservation_seconds))
      returning * into r;
  exception when unique_violation then
    return public._fail('busy', 'Someone else just took that phone. Please try again.');
  end;
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, detail)
    values (f.org_id, f.id, r.id, r.asset_id, s.id, 'allocated', 'system', jsonb_build_object('policy', v_policy)),
           (f.org_id, f.id, r.id, r.asset_id, s.id, 'reserved', 'system', jsonb_build_object('expires_at', r.expires_at));
  return public._reservation_json(r, v_now, false);
end;
$$;

create function public._access_blocks_new_work(p_staff uuid, p_now timestamptz) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select public._staff_access_state(p_staff, p_now) in ('expired', 'revoked', 'scheduled') $$;

-- ------------------------------------------------------------------ the one door for staff actions
alter function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text) rename to _perform_asset_action_core;

create function public.perform_asset_action(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text default null, p_kiosk_id uuid default null, p_asset_id uuid default null, p_note text default null, p_to_ref text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v jsonb;
  v_hint text;
begin
  if p_action in ('reserve_phone', 'cancel_reservation', 'begin_return', 'smart_exit') then
    return public._dock_action(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_kiosk_id, p_asset_id);
  end if;
  begin
    v := public._perform_asset_action_core(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
  exception when raise_exception then
    get stacked diagnostics v_hint = pg_exception_hint;
    if v_hint = 'not_allocated' then
      perform public._dock_drop_invalid(p_employee_ref, p_qr_token, p_asset_id, p_kiosk_id);
      return public._fail('not_allocated', 'This item is set aside for someone else. Ask a manager if you need it.');
    elsif v_hint = 'reserved_for_other' then
      return public._fail('reserved', 'This item has just been set aside for a colleague. Please try again in a moment or choose another.');
    elsif v_hint = 'out_of_service' then
      return public._fail('out_of_service', 'This item has been taken out of service. Please tell a manager.');
    end if;
    raise;
  end;
  if p_action = 'lookup' and coalesce((v->>'ok')::boolean, false) then
    v := public._dock_decorate_lookup(v, p_employee_ref, p_qr_token, p_kiosk_id, p_asset_id);
  end if;
  return v;
end;
$$;

-- ------------------------------------------------------------------ hardware-neutral confirmation functions (service role only)
-- A future dock gateway calls these. Nothing here knows a vendor or a protocol: it records what was verified and when.
create function public._device_kiosk_ok(p_kiosk uuid, p_facility uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.kiosks k where k.id = p_kiosk and k.facility_id = p_facility and k.enrolled_at is not null and k.revoked_at is null) $$;

create function public.dock_authorise_unlock(p_reservation uuid, p_kiosk uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.equipment_reservations;
  a public.assets;
  v_now timestamptz := clock_timestamp();
  v_bad text;
begin
  select * into r from public.equipment_reservations where id = p_reservation;
  if r.id is null then return public._fail('not_found', 'Unknown reservation.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || r.facility_id::text, 0));
  select * into r from public.equipment_reservations where id = p_reservation for update;
  if r.status <> 'reserved' or r.expires_at <= v_now then return public._fail('reservation_ended', 'This reservation is no longer valid.'); end if;
  if r.kiosk_id is distinct from p_kiosk or not public._device_kiosk_ok(p_kiosk, r.facility_id) then
    return public._fail('device_not_authorised', 'This device is not authorised for this reservation.');
  end if;
  select * into a from public.assets where id = r.asset_id;
  -- permissions are re-checked now, not trusted from when the reservation was made
  v_bad := case
    when not exists (select 1 from public.staff s where s.id = r.staff_id and s.active) then 'staff_inactive'
    when public._staff_access_state(r.staff_id, v_now) not in ('permanent', 'active') then 'access_ended'
    when public._allocation_decision(r.staff_id, r.asset_id, v_now) <> 'ok' then 'not_allocated'
    when not public._staff_may_handle(r.staff_id, r.asset_id, v_now) then 'not_permitted'
    when a.status <> 'available' or a.out_of_service_at is not null then 'item_unavailable'
    when not public._hardware_ok(a.id) then 'hardware_not_ready'
  end;
  if v_bad is not null then
    update public.equipment_reservations set status = 'cancelled', closed_at = v_now, close_reason = 'unlock refused: ' || v_bad where id = r.id;
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, detail)
      values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'reservation_cancelled', 'system', jsonb_build_object('reason', v_bad));
    return public._fail(v_bad, 'This request can no longer be completed.');
  end if;
  if not exists (select 1 from public.dock_events e where e.reservation_id = r.id and e.type = 'unlock_authorised') then
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, device_ref)
      values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'unlock_authorised', 'device', left(p_kiosk::text, 60));
  end if;
  return jsonb_build_object('ok', true, 'reservation_id', r.id, 'asset_id', r.asset_id, 'bay', public._bay_json(r.asset_id), 'expires_at', r.expires_at);
end;
$$;

-- unlocked -> removed -> relocked, in that order. Anything out of order, or arriving for a claim that is no longer live, goes to a manager.
create function public.dock_record_device_event(p_reservation uuid, p_type text, p_device_ref text, p_detail jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.equipment_reservations;
  v_now timestamptz := clock_timestamp();
  v_ok boolean;
begin
  if p_type not in ('unlocked', 'removed', 'relocked') then return public._fail('bad_request', 'Unknown event.'); end if;
  select * into r from public.equipment_reservations where id = p_reservation;
  if r.id is null then return public._fail('not_found', 'Unknown reservation.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || r.facility_id::text, 0));
  if exists (select 1 from public.dock_events e where e.reservation_id = r.id and e.type = p_type) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  v_ok := case p_type
    when 'unlocked' then exists (select 1 from public.dock_events e where e.reservation_id = r.id and e.type = 'unlock_authorised')
    when 'removed' then exists (select 1 from public.dock_events e where e.reservation_id = r.id and e.type = 'unlocked')
    else exists (select 1 from public.dock_events e where e.reservation_id = r.id and e.type = 'unlocked') end
    and r.status in ('reserved', 'consumed', 'needs_reconciliation');
  if not v_ok then
    begin
      update public.equipment_reservations set status = 'needs_reconciliation', closed_at = null, close_reason = 'unexpected device event: ' || p_type where id = r.id and status in ('reserved', 'expired', 'cancelled');
    exception when unique_violation then null;   -- another live claim exists; the event below still alerts managers
    end;
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, device_ref, detail)
      values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'needs_reconciliation', 'device', left(p_device_ref, 60),
              jsonb_build_object('unexpected', p_type, 'status', r.status));
    return public._fail('out_of_order', 'That event was not expected. A manager will check it.');
  end if;
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, device_ref, detail)
    values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, p_type, 'device', left(p_device_ref, 60), coalesce(p_detail, '{}'::jsonb) - 'secret');
  return jsonb_build_object('ok', true);
end;
$$;

-- Custody is recorded once, after verified physical removal, by the same collect path staff use. An unlock command alone never does it.
create function public.dock_confirm_collection(p_reservation uuid, p_device_ref text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.equipment_reservations;
  v_pin text;
  v_ref text;
  v jsonb;
begin
  select * into r from public.equipment_reservations where id = p_reservation;
  if r.id is null then return public._fail('not_found', 'Unknown reservation.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || r.facility_id::text, 0));
  select * into r from public.equipment_reservations where id = p_reservation for update;
  if not exists (select 1 from public.dock_events e where e.reservation_id = r.id and e.type = 'removed') then
    return public._fail('removal_not_verified', 'The phone has not been confirmed as removed, so nothing was recorded.');
  end if;
  select pe.pin_hash, pe.employee_ref into v_pin, v_ref from public.staff s join public.people pe on pe.id = s.person_id where s.id = r.staff_id;
  v := public._perform_asset_action_core('collect', v_ref, v_pin, 'dock-collect:' || r.id::text, 'dock:' || coalesce(left(p_device_ref, 40), 'device'), null, r.kiosk_id, r.asset_id, null, null);
  if not coalesce((v->>'ok')::boolean, false) then
    -- the phone is physically gone but AssetTap would not record it: never make it quietly available again
    update public.equipment_reservations set status = 'needs_reconciliation', closed_at = null, close_reason = 'custody refused: ' || coalesce(v->>'code', 'unknown')
     where id = r.id and status in ('reserved', 'expired', 'cancelled');
    insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, device_ref, detail)
      values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'needs_reconciliation', 'system', left(p_device_ref, 60), jsonb_build_object('code', v->>'code'));
    return v || jsonb_build_object('needs_reconciliation', true);
  end if;
  return v || jsonb_build_object('reservation_id', r.id);
end;
$$;

-- Return: presence alone is not proof. The device must report the identity it read from the handset, and it must match.
create function public.dock_confirm_return(p_asset uuid, p_device_ref text, p_identity_ref text, p_presence boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  c public.custody;
  v_pin text;
  v_ref text;
  v jsonb;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null then return public._fail('not_found', 'Unknown item.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || a.facility_id::text, 0));
  select * into c from public.custody where asset_id = a.id and returned_at is null;
  if c.id is null then return public._fail('not_held', 'That item is not checked out.'); end if;
  if p_presence is not true then
    insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, device_ref) values (a.org_id, a.facility_id, a.id, c.staff_id, 'return_presence', 'device', left(p_device_ref, 60));
    return public._fail('presence_not_confirmed', 'The item has not been detected in the compartment.');
  end if;
  if p_identity_ref is null or not (p_identity_ref = a.qr_token or upper(p_identity_ref) = a.short_code) then
    insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, device_ref, detail)
      values (a.org_id, a.facility_id, a.id, c.staff_id, 'wrong_item', 'device', left(p_device_ref, 60), jsonb_build_object('identity_read', p_identity_ref is not null));
    return public._fail('wrong_item', 'That is not the item that was checked out. A manager will check it.');
  end if;
  insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, device_ref) values (a.org_id, a.facility_id, a.id, c.staff_id, 'return_verified', 'device', left(p_device_ref, 60));
  select pe.pin_hash, pe.employee_ref into v_pin, v_ref from public.staff s join public.people pe on pe.id = s.person_id where s.id = c.staff_id;
  v := public._perform_asset_action_core('return', v_ref, v_pin, 'dock-return:' || c.id::text, 'dock:' || coalesce(left(p_device_ref, 40), 'device'), a.qr_token, null, null, null, null);
  if not coalesce((v->>'ok')::boolean, false) then
    insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, device_ref, detail)
      values (a.org_id, a.facility_id, a.id, c.staff_id, 'needs_reconciliation', 'system', left(p_device_ref, 60), jsonb_build_object('code', v->>'code'));
    return v || jsonb_build_object('needs_reconciliation', true, 'message', 'The person can no longer sign in, so a manager must complete this return.');
  end if;
  insert into public.dock_events (org_id, facility_id, asset_id, staff_id, type, source, device_ref) values (a.org_id, a.facility_id, a.id, c.staff_id, 'return_recorded', 'device', left(p_device_ref, 60));
  return v;
end;
$$;

create function public.dock_report_hardware_state(p_asset uuid, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  k text;
begin
  select * into a from public.assets where id = p_asset;
  if a.id is null then return public._fail('not_found', 'Unknown item.'); end if;
  for k in select jsonb_object_keys(coalesce(p_state, '{}'::jsonb)) loop
    if k not in ('present', 'compartment_available', 'door_closed', 'lock_ok', 'dock_online', 'battery_pct', 'hardware_fault') then
      return public._fail('bad_request', 'Unknown field: ' || left(k, 30));
    end if;
  end loop;
  insert into public.asset_hardware_state (asset_id, present, compartment_available, door_closed, lock_ok, dock_online, battery_pct, hardware_fault, reported_at)
    values (a.id, (p_state->>'present')::boolean, (p_state->>'compartment_available')::boolean, (p_state->>'door_closed')::boolean,
            (p_state->>'lock_ok')::boolean, (p_state->>'dock_online')::boolean, (p_state->>'battery_pct')::int, (p_state->>'hardware_fault')::boolean, now())
  on conflict (asset_id) do update set present = excluded.present, compartment_available = excluded.compartment_available, door_closed = excluded.door_closed,
    lock_ok = excluded.lock_ok, dock_online = excluded.dock_online, battery_pct = excluded.battery_pct, hardware_fault = excluded.hardware_fault, reported_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- Housekeeping the daily job can call: expires abandoned claims in every facility.
create function public.dock_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer := 0; f uuid;
begin
  for f in select distinct facility_id from public.equipment_reservations where status = 'reserved' and expires_at <= p_now loop
    n := n + public._expire_reservations(f, p_now);
  end loop;
  return jsonb_build_object('expired', n);
end;
$$;

-- ------------------------------------------------------------------ manager functions (signed-in managers only; each re-checks permission)
create function public._dock_fac(p_facility uuid, p_permission text default 'manage_allocation') returns public.facilities
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare f public.facilities;
begin
  select * into f from public.facilities where id = p_facility;
  perform public._require_permission(f.org_id, f.id, p_permission);
  return f;
end;
$$;

create function public._dock_clean(p_text text, p_max integer, p_what text, p_required boolean default true) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare t text := btrim(coalesce(p_text, ''));
begin
  if t = '' then
    if p_required then raise exception 'Enter %', p_what; end if;
    return null;
  end if;
  if char_length(t) > p_max or t ~ '[[:cntrl:]]' then raise exception 'That % is not valid (up to % characters, no special characters)', p_what, p_max; end if;
  return t;
end;
$$;

create function public._alloc_summary(p_asset uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select case al.mode
      when 'pool' then 'Pool: ' || (select p.name from public.allocation_pools p where p.id = al.pool_id)
      else initcap(al.mode) || ': ' || coalesce(nullif(concat_ws(', ',
             (select string_agg(jr.label, ', ' order by jr.label) from public.allocation_subjects s join public.job_roles jr on jr.id = s.role_id where s.asset_id = al.asset_id),
             (select count(*) || ' ' || case when count(*) = 1 then 'person' else 'people' end from public.allocation_subjects s where s.asset_id = al.asset_id and s.staff_id is not null having count(*) > 0)
           ), ''), 'nobody') ||
           coalesce(' (fallback: ' || (select p.name from public.allocation_pools p where p.id = al.fallback_pool_id) || ')', '') end
      from public.asset_allocations al where al.asset_id = p_asset), 'Not managed (anyone may collect)');
$$;

-- Configuration may not silently change a claim that is in progress.
create function public._no_live_claim(p_asset uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if (public._live_reservation(p_asset, clock_timestamp())).id is not null then
    raise exception 'This phone is reserved right now. Cancel the reservation first, or wait for it to finish.';
  end if;
end;
$$;

-- ---- roles
create function public.dock_roles_list(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  perform public._install_job_roles(f.org_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'key', r.key, 'label', r.label, 'kind', r.kind, 'group', r.grp, 'sort', r.sort,
            'active', r.active, 'is_default', r.is_default,
            'staff_count', (select count(*) from public.staff_job_roles x join public.staff s on s.id = x.staff_id where x.role_id = r.id and x.revoked_at is null and s.facility_id = f.id and s.active)) order by r.sort, r.label)
           from public.job_roles r where r.org_id = f.org_id), '[]'::jsonb);
end;
$$;

create function public.dock_role_save(p_facility uuid, p_role uuid, p_label text, p_kind text, p_group text, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  r public.job_roles;
  v_label text := public._dock_clean(p_label, 80, 'a role name');
  v_group text := public._dock_clean(p_group, 60, 'a group');
begin
  if p_kind not in ('professional', 'operational') then raise exception 'Choose professional or operational'; end if;
  if exists (select 1 from public.job_roles x where x.org_id = f.org_id and lower(x.label) = lower(v_label) and x.id is distinct from p_role and x.active) then
    raise exception 'A role with that name already exists';
  end if;
  if p_role is null then
    insert into public.job_roles (org_id, key, label, kind, grp, sort, active)
      values (f.org_id, 'custom_' || substr(md5(random()::text || clock_timestamp()::text), 1, 10), v_label, p_kind, v_group, 900, coalesce(p_active, true)) returning * into r;
    perform public._audit(f.org_id, f.id, 'job_role_changed', r.id, 'Added role ' || v_label);
  else
    select * into r from public.job_roles where id = p_role and org_id = f.org_id for update;
    if r.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
    update public.job_roles set label = v_label, grp = v_group, active = coalesce(p_active, active),
           kind = case when is_default then kind else p_kind end where id = r.id;
    perform public._audit(f.org_id, f.id, 'job_role_changed', r.id, left(r.label || ' to ' || v_label || case when r.active is distinct from coalesce(p_active, r.active) then (case when coalesce(p_active, r.active) then ', switched on' else ', switched off' end) else '' end, 190));
  end if;
  return jsonb_build_object('ok', true, 'id', r.id);
end;
$$;

create function public.dock_staff_role_assign(p_staff uuid, p_role uuid, p_assignment text, p_ends_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  f public.facilities;
  r public.job_roles;
  v_id uuid;
begin
  select * into s from public.staff where id = p_staff;
  f := public._dock_fac(s.facility_id);
  select * into r from public.job_roles where id = p_role and org_id = f.org_id and active;
  if r.id is null then raise exception 'Choose a role from the list'; end if;
  if p_assignment not in ('primary', 'acting') then raise exception 'Choose professional designation or acting responsibility'; end if;
  if p_assignment = 'acting' and p_ends_at is not null and (p_ends_at <= now() or p_ends_at > now() + interval '90 days') then
    raise exception 'The end time must be in the future and within 90 days';
  end if;
  if not s.active then raise exception 'Reactivate this person first'; end if;
  insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, ends_at, assigned_by, assigned_by_email, reason)
    values (f.org_id, s.id, r.id, p_assignment, case when p_assignment = 'acting' then p_ends_at end, (select auth.uid()), public._actor_email(), public._dock_clean(p_reason, 200, 'a reason', false))
    on conflict (staff_id, role_id, assignment) where revoked_at is null do nothing
    returning id into v_id;
  if v_id is null then raise exception 'They already have that role'; end if;
  perform public._audit(f.org_id, f.id, 'staff_role_changed', s.id, left('Added ' || r.label || ' (' || p_assignment || ')' || coalesce(' until ' || to_char(p_ends_at, 'DD Mon HH24:MI') || ' UTC', ''), 190));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create function public.dock_staff_role_remove(p_assignment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  x public.staff_job_roles;
  s public.staff;
  f public.facilities;
  v_label text;
begin
  select * into x from public.staff_job_roles where id = p_assignment;
  select * into s from public.staff where id = x.staff_id;
  f := public._dock_fac(s.facility_id);
  if x.revoked_at is not null then raise exception 'That role was already removed'; end if;
  update public.staff_job_roles set revoked_at = now() where id = x.id;
  select label into v_label from public.job_roles where id = x.role_id;
  perform public._audit(f.org_id, f.id, 'staff_role_changed', s.id, left('Removed ' || v_label || ' (' || x.assignment || ')' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 190));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.dock_staff_roles(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'category', s.category,
      'roles', coalesce((select jsonb_agg(jsonb_build_object('assignment_id', x.id, 'role_id', jr.id, 'label', jr.label, 'assignment', x.assignment, 'ends_at', x.ends_at,
                          'live', x.starts_at <= now() and (x.ends_at is null or now() < x.ends_at)) order by x.assignment, jr.label)
                 from public.staff_job_roles x join public.job_roles jr on jr.id = x.role_id where x.staff_id = s.id and x.revoked_at is null), '[]'::jsonb)) order by s.display_name)
    from public.staff s where s.facility_id = f.id and s.active), '[]'::jsonb);
end;
$$;

-- ---- phones
create function public.dock_phone_add(p_facility uuid, p_name text, p_phone_number text, p_extension text, p_description text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  v_name text := public._dock_clean(p_name, 120, 'a phone name');
  v_ext text := public._dock_clean(p_extension, 12, 'an extension', false);
  v_num text := public._dock_clean(p_phone_number, 24, 'a phone number', false);
  a public.assets;
begin
  if v_ext is not null and exists (select 1 from public.assets x where x.facility_id = f.id and x.status <> 'retired' and lower(x.extension) = lower(v_ext)) then
    raise exception 'Extension % is already used by another phone at this facility', v_ext;
  end if;
  insert into public.assets (org_id, facility_id, name, category, short_code, qr_token, phone_number, extension, description)
    values (f.org_id, f.id, v_name, 'Phone', public._new_short_code(f.id), public._new_qr_token(), v_num, v_ext, public._dock_clean(p_description, 200, 'a description', false))
    returning * into a;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type) values (a.org_id, a.facility_id, a.id, (select auth.uid()), 'created');
  perform public._audit(f.org_id, f.id, 'dock_phone_added', a.id, left('Added ' || v_name || coalesce(', ext ' || v_ext, ''), 190));
  return jsonb_build_object('ok', true, 'id', a.id, 'short_code', a.short_code);
end;
$$;

create function public.dock_phone_update(p_asset uuid, p_name text, p_phone_number text, p_extension text, p_description text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  f public.facilities;
  v_name text := public._dock_clean(p_name, 120, 'a phone name');
  v_ext text := public._dock_clean(p_extension, 12, 'an extension', false);
  v_num text := public._dock_clean(p_phone_number, 24, 'a phone number', false);
  v_desc text := public._dock_clean(p_description, 200, 'a description', false);
  v_change text := '';
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  select * into a from public.assets where id = p_asset for update;
  if a.status = 'retired' then raise exception 'Retired phones cannot be edited. Register the replacement as a new phone.'; end if;
  if v_ext is not null and exists (select 1 from public.assets x where x.facility_id = a.facility_id and x.id <> a.id and x.status <> 'retired' and lower(x.extension) = lower(v_ext)) then
    raise exception 'Extension % is already used by another phone at this facility', v_ext;
  end if;
  if a.name is distinct from v_name then v_change := v_change || 'name ' || a.name || ' to ' || v_name || '; '; end if;
  if a.extension is distinct from v_ext then v_change := v_change || 'ext ' || coalesce(a.extension, 'none') || ' to ' || coalesce(v_ext, 'none') || '; '; end if;
  if a.phone_number is distinct from v_num then v_change := v_change || 'number ' || coalesce(a.phone_number, 'none') || ' to ' || coalesce(v_num, 'none') || '; '; end if;
  if a.description is distinct from v_desc then v_change := v_change || 'description changed; '; end if;
  if v_change = '' then return jsonb_build_object('ok', true, 'changed', false); end if;
  update public.assets set name = v_name, extension = v_ext, phone_number = v_num, description = v_desc, updated_at = now() where id = a.id;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note) values (a.org_id, a.facility_id, a.id, (select auth.uid()), 'updated', 'Details edited');
  perform public._audit(f.org_id, f.id, 'dock_phone_changed', a.id, left(v_change || coalesce('reason: ' || nullif(btrim(p_reason), ''), ''), 190));
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

-- faulty | out_of_service | in_service | retired. Never touches who holds the phone.
create function public.dock_phone_set_state(p_asset uuid, p_state text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  f public.facilities;
  v_reason text := public._dock_clean(p_reason, 200, 'a reason');
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  select * into a from public.assets where id = p_asset for update;
  if p_state not in ('faulty', 'out_of_service', 'in_service', 'retired') then raise exception 'Choose faulty, out of service, back in service or retired'; end if;
  if a.status = 'retired' then raise exception 'This phone is already retired'; end if;
  if p_state <> 'in_service' then perform public._no_live_claim(a.id); end if;
  if p_state = 'faulty' then
    if a.status = 'checked_out' then raise exception 'Someone is holding this phone. Once it is returned you can mark it faulty.'; end if;
    if a.status = 'available' then
      update public.assets set status = 'faulty', updated_at = now() where id = a.id;
      insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note) values (a.org_id, a.facility_id, a.id, (select auth.uid()), 'fault_reported', v_reason);
    end if;
  elsif p_state = 'out_of_service' then
    update public.assets set out_of_service_at = coalesce(out_of_service_at, now()), out_of_service_reason = v_reason, updated_at = now() where id = a.id;
  elsif p_state = 'in_service' then
    update public.assets set out_of_service_at = null, out_of_service_reason = null, updated_at = now() where id = a.id;
    if a.status = 'faulty' then perform public.manager_asset_action(a.id, 'resolve_fault', v_reason); end if;
  else
    if a.status = 'checked_out' then raise exception 'Someone is holding this phone. Retire it after it has been returned.'; end if;
    perform public.manager_asset_action(a.id, 'retire', v_reason);
    update public.dock_bays set asset_id = null where asset_id = a.id;
  end if;
  perform public._audit(f.org_id, f.id, 'dock_phone_state_changed', a.id, left(a.status || ' to ' || p_state || ': ' || v_reason, 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- A new handset takes over a retired one's place. The old handset (and its whole history) stays exactly as it was.
create function public.dock_phone_replace(p_old uuid, p_name text, p_phone_number text, p_extension text, p_description text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o public.assets;
  f public.facilities;
  n public.assets;
  v_ext text;
  v_bay record;
  v_reason text := public._dock_clean(p_reason, 200, 'a reason');
  v_summary text;
begin
  select * into o from public.assets where id = p_old;
  f := public._dock_fac(o.facility_id);
  select * into o from public.assets where id = p_old for update;
  if o.status = 'retired' then raise exception 'That phone is already retired'; end if;
  if o.status = 'checked_out' then raise exception 'Someone is holding the old phone. Replace it after it has been returned.'; end if;
  perform public._no_live_claim(o.id);
  v_ext := coalesce(public._dock_clean(p_extension, 12, 'an extension', false), o.extension);
  v_summary := public._alloc_summary(o.id);
  perform public.manager_asset_action(o.id, 'retire', 'Replaced: ' || v_reason);
  if v_ext is not null and exists (select 1 from public.assets x where x.facility_id = o.facility_id and x.status <> 'retired' and lower(x.extension) = lower(v_ext)) then
    raise exception 'Extension % is already used by another phone at this facility', v_ext;
  end if;
  insert into public.assets (org_id, facility_id, name, category, short_code, qr_token, phone_number, extension, description)
    values (o.org_id, o.facility_id, public._dock_clean(coalesce(nullif(btrim(p_name), ''), o.name), 120, 'a phone name'), 'Phone', public._new_short_code(o.facility_id), public._new_qr_token(),
            coalesce(public._dock_clean(p_phone_number, 24, 'a phone number', false), o.phone_number), v_ext,
            coalesce(public._dock_clean(p_description, 200, 'a description', false), o.description))
    returning * into n;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note) values (n.org_id, n.facility_id, n.id, (select auth.uid()), 'created', 'Replaces ' || o.short_code);
  -- the new handset inherits the old one's place: allocation rules and compartment
  insert into public.asset_allocations (asset_id, org_id, facility_id, mode, pool_id, fallback_pool_id, updated_by)
    select n.id, org_id, facility_id, mode, pool_id, fallback_pool_id, (select auth.uid()) from public.asset_allocations where asset_id = o.id;
  insert into public.allocation_subjects (asset_id, role_id, staff_id) select n.id, role_id, staff_id from public.allocation_subjects where asset_id = o.id;
  update public.dock_bays set asset_id = null where asset_id = o.id returning dock_id, bay_no into v_bay;
  if v_bay.dock_id is not null then update public.dock_bays set asset_id = n.id where dock_id = v_bay.dock_id and bay_no = v_bay.bay_no; end if;
  delete from public.allocation_subjects where asset_id = o.id;
  delete from public.asset_allocations where asset_id = o.id;
  perform public._audit(f.org_id, f.id, 'dock_phone_replaced', n.id, left(o.short_code || ' replaced by ' || n.short_code || ' (' || v_summary || ')' || ': ' || v_reason, 190));
  return jsonb_build_object('ok', true, 'id', n.id, 'short_code', n.short_code);
end;
$$;

-- ---- pools and allocation rules
create function public.dock_pool_save(p_facility uuid, p_pool uuid, p_name text, p_is_open boolean, p_role_ids uuid[], p_fallback uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  p public.allocation_pools;
  v_name text := public._dock_clean(p_name, 60, 'a pool name');
  v_roles uuid[] := coalesce(p_role_ids, '{}');
begin
  if not coalesce(p_is_open, false) and cardinality(v_roles) = 0 then raise exception 'Choose at least one role, or make it a general pool for everyone'; end if;
  if (select count(*) from public.job_roles r where r.id = any (v_roles) and r.org_id = f.org_id) <> cardinality(v_roles) then raise exception 'Choose roles from the list'; end if;
  if p_fallback is not null and not exists (select 1 from public.allocation_pools x where x.id = p_fallback and x.facility_id = f.id and x.active and x.id is distinct from p_pool) then
    raise exception 'Choose a fallback pool from this facility';
  end if;
  if p_pool is null then
    insert into public.allocation_pools (org_id, facility_id, name, is_open, fallback_pool_id, active) values (f.org_id, f.id, v_name, coalesce(p_is_open, false), p_fallback, coalesce(p_active, true)) returning * into p;
  else
    select * into p from public.allocation_pools where id = p_pool and facility_id = f.id for update;
    if p.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
    if p.active and not coalesce(p_active, true) and exists (select 1 from public.asset_allocations al where al.pool_id = p.id) then
      raise exception 'This pool still has phones. Move them to another pool or set them to not managed first.';
    end if;
    update public.allocation_pools set name = v_name, is_open = coalesce(p_is_open, false), fallback_pool_id = p_fallback, active = coalesce(p_active, true) where id = p.id;
    delete from public.pool_roles where pool_id = p.id;
  end if;
  insert into public.pool_roles (pool_id, role_id) select p.id, unnest(v_roles);
  perform public._audit(f.org_id, f.id, 'pool_changed', p.id, left(case when p_pool is null then 'Created pool ' else 'Saved pool ' end || v_name ||
    ' (' || case when coalesce(p_is_open, false) then 'general' else cardinality(v_roles) || ' roles' end || ')', 190));
  return jsonb_build_object('ok', true, 'id', p.id);
end;
$$;

create function public.dock_allocation_set(p_asset uuid, p_mode text, p_pool uuid, p_fallback uuid, p_role_ids uuid[], p_staff_ids uuid[], p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  f public.facilities;
  v_roles uuid[] := coalesce(p_role_ids, '{}');
  v_staff uuid[] := coalesce(p_staff_ids, '{}');
  v_before text;
  v_after text;
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  select * into a from public.assets where id = p_asset for update;
  if a.status = 'retired' then raise exception 'Retired phones cannot be allocated'; end if;
  if p_mode not in ('dedicated', 'restricted', 'pool', 'none') then raise exception 'Choose dedicated, restricted, pool or not managed'; end if;
  perform public._no_live_claim(a.id);
  v_before := public._alloc_summary(a.id);
  if p_mode in ('dedicated', 'restricted') then
    if cardinality(v_roles) + cardinality(v_staff) = 0 then raise exception 'Choose at least one role or person'; end if;
    if (select count(*) from public.job_roles r where r.id = any (v_roles) and r.org_id = f.org_id and r.active) <> cardinality(v_roles) then raise exception 'Choose roles from the list'; end if;
    if (select count(*) from public.staff s where s.id = any (v_staff) and s.facility_id = f.id and s.active) <> cardinality(v_staff) then raise exception 'Choose people who work at this facility'; end if;
    if p_fallback is not null and (p_mode <> 'dedicated' or not exists (select 1 from public.allocation_pools x where x.id = p_fallback and x.facility_id = f.id and x.active)) then
      raise exception 'The fallback must be an active pool at this facility, and only dedicated phones can have one';
    end if;
  end if;
  if p_mode = 'pool' and not exists (select 1 from public.allocation_pools x where x.id = p_pool and x.facility_id = f.id and x.active) then raise exception 'Choose a pool from this facility'; end if;

  delete from public.allocation_subjects where asset_id = a.id;
  delete from public.asset_allocations where asset_id = a.id;
  if p_mode <> 'none' then
    insert into public.asset_allocations (asset_id, org_id, facility_id, mode, pool_id, fallback_pool_id, updated_by)
      values (a.id, a.org_id, a.facility_id, p_mode, case when p_mode = 'pool' then p_pool end, case when p_mode = 'dedicated' then p_fallback end, (select auth.uid()));
    if p_mode in ('dedicated', 'restricted') then
      insert into public.allocation_subjects (asset_id, role_id) select a.id, unnest(v_roles);
      insert into public.allocation_subjects (asset_id, staff_id) select a.id, unnest(v_staff);
    end if;
  end if;
  v_after := public._alloc_summary(a.id);
  perform public._audit(f.org_id, f.id, 'allocation_changed', a.id, left(a.name || ': ' || v_before || ' to ' || v_after || coalesce('. ' || nullif(btrim(p_reason), ''), ''), 190));
  return jsonb_build_object('ok', true, 'summary', v_after, 'held_by_someone', a.status = 'checked_out');
end;
$$;

create function public.dock_temp_assign(p_asset uuid, p_staff uuid, p_ends_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.assets;
  f public.facilities;
  s public.staff;
  r public.equipment_reservations;
  v_id uuid;
begin
  select * into a from public.assets where id = p_asset;
  f := public._dock_fac(a.facility_id);
  select * into s from public.staff where id = p_staff and facility_id = a.facility_id and active;
  if s.id is null then raise exception 'Choose someone who works at this facility'; end if;
  if a.status = 'retired' then raise exception 'Retired phones cannot be assigned'; end if;
  if p_ends_at is null or p_ends_at <= now() or p_ends_at > now() + interval '31 days' then raise exception 'The end time must be in the future and within 31 days'; end if;
  r := public._live_reservation(a.id, clock_timestamp());
  if r.id is not null and r.staff_id <> s.id then raise exception 'This phone is reserved for someone else right now. Cancel that reservation first.'; end if;
  update public.allocation_temp set revoked_at = now() where asset_id = a.id and revoked_at is null;   -- one at a time
  insert into public.allocation_temp (org_id, facility_id, asset_id, staff_id, ends_at, reason, created_by, created_by_email)
    values (a.org_id, a.facility_id, a.id, s.id, p_ends_at, public._dock_clean(p_reason, 200, 'a reason'), (select auth.uid()), public._actor_email()) returning id into v_id;
  perform public._audit(f.org_id, f.id, 'temp_assignment_changed', a.id, left(a.name || ' assigned to one person until ' || to_char(p_ends_at, 'DD Mon HH24:MI') || ' UTC: ' || btrim(p_reason), 190));
  return jsonb_build_object('ok', true, 'id', v_id, 'held_by_someone', a.status = 'checked_out');
end;
$$;

create function public.dock_temp_revoke(p_temp uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t public.allocation_temp;
  f public.facilities;
begin
  select * into t from public.allocation_temp where id = p_temp;
  f := public._dock_fac(t.facility_id);
  if t.revoked_at is not null then raise exception 'That assignment has already ended'; end if;
  update public.allocation_temp set revoked_at = now() where id = t.id;
  perform public._audit(f.org_id, f.id, 'temp_assignment_changed', t.asset_id, left('Temporary assignment ended' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---- reservations
create function public.dock_reservation_cancel(p_reservation uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.equipment_reservations;
  f public.facilities;
begin
  select * into r from public.equipment_reservations where id = p_reservation;
  f := public._dock_fac(r.facility_id);
  perform pg_advisory_xact_lock(hashtextextended('assettap:dock:' || r.facility_id::text, 0));
  update public.equipment_reservations set status = 'cancelled', closed_at = now(), close_reason = left('cancelled by a manager: ' || coalesce(nullif(btrim(p_reason), ''), 'no reason given'), 200), closed_by = (select auth.uid())
   where id = r.id and status = 'reserved' returning * into r;
  if r.id is null then raise exception 'That reservation is not waiting any more'; end if;
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source, detail) values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'reservation_cancelled', 'manager', '{}'::jsonb);
  perform public._audit(f.org_id, f.id, 'reservation_cancelled', r.asset_id, left('Reservation cancelled' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- A manager has looked at the phone and the dock and decided what really happened; the real state is then recorded with the usual tools.
create function public.dock_reconcile_resolve(p_reservation uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.equipment_reservations;
  f public.facilities;
begin
  select * into r from public.equipment_reservations where id = p_reservation;
  f := public._dock_fac(r.facility_id);
  update public.equipment_reservations set status = 'reconciled', closed_at = now(), close_reason = left(public._dock_clean(p_reason, 200, 'what you found'), 200), closed_by = (select auth.uid())
   where id = r.id and status = 'needs_reconciliation' returning * into r;
  if r.id is null then raise exception 'That request does not need checking'; end if;
  insert into public.dock_events (org_id, facility_id, reservation_id, asset_id, staff_id, type, source) values (r.org_id, r.facility_id, r.id, r.asset_id, r.staff_id, 'reconciliation_resolved', 'manager');
  perform public._audit(f.org_id, f.id, 'reconciliation_resolved', r.asset_id, left('Checked by a manager: ' || btrim(p_reason), 190));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.dock_settings_set(p_facility uuid, p_seconds integer, p_manual boolean, p_reminder integer, p_require_hardware boolean, p_min_battery integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.facilities := public._dock_fac(p_facility);
begin
  if p_seconds not between 10 and 300 then raise exception 'The reservation time must be between 10 and 300 seconds'; end if;
  if p_reminder not between 0 and 240 then raise exception 'The return reminder must be between 0 and 240 minutes'; end if;
  if p_min_battery is not null and p_min_battery not between 1 and 100 then raise exception 'The battery level must be between 1 and 100'; end if;
  update public.facilities set reservation_seconds = p_seconds, manual_phone_selection = coalesce(p_manual, false), return_reminder_minutes = p_reminder,
         require_hardware_ready = coalesce(p_require_hardware, false), min_battery_pct = p_min_battery where id = f.id;
  perform public._audit(f.org_id, f.id, 'dock_settings_changed', f.id, left('Reservation ' || f.reservation_seconds || 's to ' || p_seconds || 's; manual selection ' || f.manual_phone_selection || ' to ' || coalesce(p_manual, false) ||
    '; reminder ' || f.return_reminder_minutes || ' to ' || p_reminder || ' min; hardware required ' || f.require_hardware_ready || ' to ' || coalesce(p_require_hardware, false), 190));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---- docks and bays (generic numbered compartments)
create function public.dock_create(p_facility uuid, p_name text, p_capacity integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  d public.docks;
  v_name text := public._dock_clean(p_name, 60, 'a dock name');
begin
  if p_capacity not between 1 and 48 then raise exception 'A dock holds between 1 and 48 compartments'; end if;
  if exists (select 1 from public.docks x where x.facility_id = f.id and x.active and lower(x.name) = lower(v_name)) then raise exception 'A dock with that name already exists'; end if;
  insert into public.docks (org_id, facility_id, name, bay_capacity) values (f.org_id, f.id, v_name, p_capacity) returning * into d;
  insert into public.dock_bays (dock_id, bay_no) select d.id, g from generate_series(1, p_capacity) g;
  perform public._audit(f.org_id, f.id, 'dock_created', d.id, left('Dock ' || v_name || ' with ' || p_capacity || ' compartments', 190));
  return jsonb_build_object('ok', true, 'id', d.id);
end;
$$;

create function public.dock_assign_bay(p_dock uuid, p_bay integer, p_asset uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  d public.docks;
  f public.facilities;
  a public.assets;
  b public.dock_bays;
  o record;
begin
  select * into d from public.docks where id = p_dock;
  f := public._dock_fac(d.facility_id);
  select * into b from public.dock_bays where dock_id = d.id and bay_no = p_bay for update;
  if b.dock_id is null then raise exception 'That dock has no compartment %. It holds % compartments.', p_bay, d.bay_capacity; end if;
  select * into a from public.assets where id = p_asset and facility_id = d.facility_id for update;
  if a.id is null then raise exception 'Choose a phone from this facility'; end if;
  if a.status = 'retired' then raise exception 'Retired phones cannot be placed in a compartment'; end if;
  if b.asset_id is not null and b.asset_id <> a.id then raise exception 'Compartment % already holds another phone. Clear it first.', p_bay; end if;
  if b.asset_id = a.id then return jsonb_build_object('ok', true, 'changed', false); end if;
  if a.status = 'checked_out' then raise exception 'Someone is holding this phone. Move it after it has been returned.'; end if;
  perform public._no_live_claim(a.id);
  select bb.dock_id, bb.bay_no, dd.name as dock_name into o from public.dock_bays bb join public.docks dd on dd.id = bb.dock_id where bb.asset_id = a.id;
  update public.dock_bays set asset_id = null where asset_id = a.id;
  update public.dock_bays set asset_id = a.id where dock_id = d.id and bay_no = p_bay;
  perform public._audit(f.org_id, f.id, 'dock_bay_changed', a.id, left(a.name || ': ' || coalesce(o.dock_name || ' bay ' || o.bay_no, 'no compartment') || ' to ' || d.name || ' bay ' || p_bay, 190));
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

create function public.dock_clear_bay(p_dock uuid, p_bay integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  d public.docks;
  f public.facilities;
  b public.dock_bays;
  a public.assets;
begin
  select * into d from public.docks where id = p_dock;
  f := public._dock_fac(d.facility_id);
  select * into b from public.dock_bays where dock_id = d.id and bay_no = p_bay for update;
  if b.asset_id is null then return jsonb_build_object('ok', true, 'changed', false); end if;
  select * into a from public.assets where id = b.asset_id for update;
  if a.status = 'checked_out' then raise exception 'Someone is holding this phone. Clear the compartment after it has been returned.'; end if;
  perform public._no_live_claim(a.id);
  update public.dock_bays set asset_id = null where dock_id = d.id and bay_no = p_bay;
  perform public._audit(f.org_id, f.id, 'dock_bay_changed', a.id, left(a.name || ': ' || d.name || ' bay ' || p_bay || ' to no compartment', 190));
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

-- ------------------------------------------------------------------ reading: overview, history, shift readiness
create function public._asset_state(p_asset uuid, p_now timestamptz) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare a public.assets;
begin
  select * into a from public.assets where id = p_asset;
  return case
    when a.status = 'retired' then 'retired'
    when a.status = 'checked_out' then 'checked_out'
    when a.status = 'missing' then 'missing'
    when a.status = 'faulty' then 'faulty'
    when a.out_of_service_at is not null then 'out_of_service'
    when (public._live_reservation(a.id, p_now)).id is not null then 'reserved'
    when public._inspection_blocked(a.id, p_now) then 'inspection_due'
    when not public._hardware_ok(a.id) then 'hardware_issue'
    else 'available' end;
end;
$$;

create function public.dock_overview(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  v_now timestamptz := clock_timestamp();
begin
  perform public._expire_reservations(f.id, v_now);
  return jsonb_build_object(
    'settings', jsonb_build_object('reservation_seconds', f.reservation_seconds, 'manual_phone_selection', f.manual_phone_selection,
      'return_reminder_minutes', f.return_reminder_minutes, 'require_hardware_ready', f.require_hardware_ready, 'min_battery_pct', f.min_battery_pct),
    'phones', coalesce((select jsonb_agg(x.j order by x.sort_name) from (
      select lower(a.name) as sort_name, jsonb_build_object(
        'id', a.id, 'name', a.name, 'short_code', a.short_code, 'extension', a.extension, 'phone_number', a.phone_number, 'description', a.description,
        'status', a.status, 'state', public._asset_state(a.id, v_now), 'out_of_service_at', a.out_of_service_at, 'out_of_service_reason', a.out_of_service_reason,
        'allocation', public._alloc_summary(a.id),
        'mode', (select al.mode from public.asset_allocations al where al.asset_id = a.id),
        'pool_id', (select al.pool_id from public.asset_allocations al where al.asset_id = a.id),
        'fallback_pool_id', (select al.fallback_pool_id from public.asset_allocations al where al.asset_id = a.id),
        'role_ids', coalesce((select jsonb_agg(s.role_id) from public.allocation_subjects s where s.asset_id = a.id and s.role_id is not null), '[]'::jsonb),
        'staff_ids', coalesce((select jsonb_agg(s.staff_id) from public.allocation_subjects s where s.asset_id = a.id and s.staff_id is not null), '[]'::jsonb),
        'bay', public._bay_json(a.id),
        'holder', (select jsonb_build_object('name', st.display_name, 'since', c.checked_out_at, 'due_at', c.due_at) from public.custody c join public.staff st on st.id = c.staff_id where c.asset_id = a.id and c.returned_at is null),
        'reservation', (select jsonb_build_object('id', r.id, 'status', r.status, 'policy', r.policy, 'staff_name', st.display_name, 'expires_at', r.expires_at)
                          from public.equipment_reservations r join public.staff st on st.id = r.staff_id where r.asset_id = a.id and (r.status = 'needs_reconciliation' or (r.status = 'reserved' and r.expires_at > v_now))),
        'temp', (select jsonb_build_object('id', t.id, 'staff_name', st.display_name, 'ends_at', t.ends_at, 'reason', t.reason)
                   from public.allocation_temp t join public.staff st on st.id = t.staff_id where t.asset_id = a.id and t.revoked_at is null and t.starts_at <= v_now and v_now < t.ends_at limit 1)) as j
        from public.assets a
       where a.facility_id = f.id and a.status <> 'retired'
         and (a.category ilike '%phone%' or a.extension is not null or exists (select 1 from public.asset_allocations al where al.asset_id = a.id)
              or exists (select 1 from public.dock_bays b where b.asset_id = a.id))) x), '[]'::jsonb),
    'pools', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'is_open', p.is_open, 'active', p.active, 'fallback_pool_id', p.fallback_pool_id,
        'role_ids', coalesce((select jsonb_agg(pr.role_id) from public.pool_roles pr where pr.pool_id = p.id), '[]'::jsonb),
        'roles', coalesce((select jsonb_agg(jr.label order by jr.label) from public.pool_roles pr join public.job_roles jr on jr.id = pr.role_id where pr.pool_id = p.id), '[]'::jsonb),
        'phone_count', (select count(*) from public.asset_allocations al join public.assets a on a.id = al.asset_id where al.pool_id = p.id and a.status <> 'retired'),
        'available_count', (select count(*) from public.asset_allocations al where al.pool_id = p.id and public._asset_state(al.asset_id, v_now) = 'available')) order by p.name)
      from public.allocation_pools p where p.facility_id = f.id), '[]'::jsonb),
    'docks', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'capacity', d.bay_capacity, 'active', d.active,
        'bays', (select jsonb_agg(jsonb_build_object('bay_no', b.bay_no, 'asset_id', b.asset_id, 'asset_name', a.name) order by b.bay_no)
                   from public.dock_bays b left join public.assets a on a.id = b.asset_id where b.dock_id = d.id)) order by d.name)
      from public.docks d where d.facility_id = f.id and d.active), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'policy', r.policy, 'staff_name', st.display_name, 'asset_name', a.name,
        'created_at', r.created_at, 'expires_at', r.expires_at, 'close_reason', r.close_reason) order by r.created_at desc)
      from (select * from public.equipment_reservations q where q.facility_id = f.id order by q.created_at desc limit 25) r
      join public.staff st on st.id = r.staff_id join public.assets a on a.id = r.asset_id), '[]'::jsonb));
end;
$$;

create function public.dock_history(p_facility uuid, p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 300);
begin
  return jsonb_build_object(
    'changes', coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'action', l.action, 'by', l.actor_email, 'detail', l.detail) order by l.created_at desc)
      from (select * from public.audit_log x where x.facility_id = f.id and x.action in (
              'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed', 'dock_created', 'allocation_changed',
              'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed', 'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved')
             order by x.created_at desc limit v_limit) l), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'type', e.type, 'source', e.source, 'asset_name', a.name, 'staff_name', st.display_name, 'detail', e.detail) order by e.at desc)
      from (select * from public.dock_events x where x.facility_id = f.id and x.type in
              ('reservation_cancelled', 'reservation_expired', 'needs_reconciliation', 'reconciliation_resolved', 'no_phone_available', 'wrong_item', 'exit_check', 'removed', 'custody_recorded')
             order by x.at desc limit v_limit) e
      left join public.assets a on a.id = e.asset_id left join public.staff st on st.id = e.staff_id), '[]'::jsonb));
end;
$$;

-- Shift readiness: is the equipment the next shift needs actually there? Needs only the right to look.
create function public.dock_readiness(p_facility uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility, 'view');
  v_now timestamptz := clock_timestamp();
  v_issues jsonb := '[]'::jsonb;
  v_ded jsonb;
  v_pools jsonb;
  v_over jsonb;
  v_left jsonb;
  v_counts jsonb;
  v_recon integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('asset_id', a.id, 'name', a.name, 'extension', a.extension, 'state', public._asset_state(a.id, v_now),
      'for', (select string_agg(x, ', ' order by x) from (
                select jr.label x from public.allocation_subjects s join public.job_roles jr on jr.id = s.role_id where s.asset_id = a.id
                union all select st.display_name from public.allocation_subjects s join public.staff st on st.id = s.staff_id where s.asset_id = a.id) q),
      'holder', (select st.display_name from public.custody c join public.staff st on st.id = c.staff_id where c.asset_id = a.id and c.returned_at is null)) order by a.name), '[]'::jsonb)
    into v_ded from public.asset_allocations al join public.assets a on a.id = al.asset_id where al.facility_id = f.id and al.mode = 'dedicated' and a.status <> 'retired';
  select coalesce(jsonb_agg(jsonb_build_object('pool_id', p.id, 'name', p.name, 'is_open', p.is_open,
      'total', (select count(*) from public.asset_allocations al join public.assets a on a.id = al.asset_id where al.pool_id = p.id and a.status <> 'retired'),
      'available', (select count(*) from public.asset_allocations al where al.pool_id = p.id and public._asset_state(al.asset_id, v_now) = 'available'),
      'roles', coalesce((select jsonb_agg(jr.label order by jr.label) from public.pool_roles pr join public.job_roles jr on jr.id = pr.role_id where pr.pool_id = p.id), '[]'::jsonb)) order by p.name), '[]'::jsonb)
    into v_pools from public.allocation_pools p where p.facility_id = f.id and p.active;
  select coalesce(jsonb_agg(jsonb_build_object('asset_id', a.id, 'name', a.name, 'holder', st.display_name, 'due_at', c.due_at,
      'minutes_overdue', floor(extract(epoch from (v_now - c.due_at)) / 60)::int) order by c.due_at), '[]'::jsonb)
    into v_over from public.custody c join public.assets a on a.id = c.asset_id join public.staff st on st.id = c.staff_id
   where c.facility_id = f.id and c.returned_at is null and c.due_at is not null and c.due_at < v_now and (a.category ilike '%phone%' or a.extension is not null or exists (select 1 from public.asset_allocations al where al.asset_id = a.id));
  select coalesce(jsonb_agg(jsonb_build_object('staff_name', st.display_name, 'at', e.at, 'holding', e.n)), '[]'::jsonb)
    into v_left from (select distinct on (x.staff_id) x.staff_id, x.at, (x.detail->>'holding')::int as n from public.dock_events x
                       where x.facility_id = f.id and x.type = 'exit_check' and x.at > v_now - interval '12 hours' order by x.staff_id, x.at desc) e
    join public.staff st on st.id = e.staff_id
   where e.n > 0 and exists (select 1 from public.custody c where c.staff_id = e.staff_id and c.returned_at is null);
  select count(*) into v_recon from public.equipment_reservations where facility_id = f.id and status = 'needs_reconciliation';
  select jsonb_object_agg(s, n) into v_counts from (
    select public._asset_state(a.id, v_now) as s, count(*) as n from public.assets a
     where a.facility_id = f.id and a.status <> 'retired' and (a.category ilike '%phone%' or a.extension is not null or exists (select 1 from public.asset_allocations al where al.asset_id = a.id)) group by 1) q;

  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_issues from (
    select to_jsonb((d->>'name') || ' (' || coalesce(d->>'for', 'nobody') || ') is ' || replace(d->>'state', '_', ' ')) as i from jsonb_array_elements(v_ded) d where d->>'state' <> 'available'
    union all
    select to_jsonb('Pool ' || (p->>'name') || ' has no phone free') from jsonb_array_elements(v_pools) p where (p->>'available')::int = 0 and (p->>'total')::int > 0
    union all
    select to_jsonb('Pool ' || (p->>'name') || ' has no phones in it') from jsonb_array_elements(v_pools) p where (p->>'total')::int = 0
    union all
    select to_jsonb((o->>'name') || ' is overdue (' || (o->>'holder') || ')') from jsonb_array_elements(v_over) o
    union all
    select to_jsonb((l->>'staff_name') || ' left with ' || (l->>'holding') || ' item(s) still out') from jsonb_array_elements(v_left) l
    union all
    select to_jsonb(v_recon || ' dock request(s) need a manager to check them') where v_recon > 0) q;

  return jsonb_build_object('generated_at', v_now, 'ready', jsonb_array_length(v_issues) = 0, 'issues', v_issues, 'counts', coalesce(v_counts, '{}'::jsonb),
    'dedicated', v_ded, 'pools', v_pools, 'overdue', v_over, 'left_with_equipment', v_left, 'needs_reconciliation', v_recon);
end;
$$;

-- ------------------------------------------------------------------ offboarding and export know about the new tables
create or replace function public.delete_organisation(p_org uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_org public.organizations;
  v_status text;
  n jsonb := '{}'::jsonb;
  c bigint;
begin
  select * into v_org from public.organizations where id = p_org;
  if v_org.id is null then raise exception 'Unknown organisation'; end if;
  if p_confirm_name is distinct from v_org.name then raise exception 'The organisation name does not match'; end if;
  select status into v_status from public.org_billing where org_id = p_org and plan_key <> 'pilot' and not (status = 'trialing' and stripe_subscription_id is null);   -- free trials and approved pilots have no paid subscription to cancel
  if v_status in ('active', 'trialing', 'past_due') then raise exception 'Cancel the subscription first'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_deleted', p_org::text);
  perform set_config('assettap.org_delete', p_org::text, true);
  -- Children before parents.
  delete from public.job_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('job_events', c);
  delete from public.jobs where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('jobs', c);
  delete from public.transfers where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('transfers', c);
  delete from public.custody where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('custody', c);
  delete from public.asset_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('asset_events', c);
  delete from public.maintenance_records where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_records', c);
  delete from public.maintenance_plans where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_plans', c);
  delete from public.notification_outbox where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('notification_outbox', c);
  delete from public.audit_log where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('audit_log', c);
  delete from public.billing_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('billing_events', c);
  delete from public.pin_attempts where facility_id in (select id from public.facilities where org_id = p_org);
  delete from public.dock_events where org_id = p_org;
  delete from public.equipment_reservations where org_id = p_org;
  delete from public.allocation_temp where org_id = p_org;
  delete from public.allocation_subjects where asset_id in (select id from public.assets where org_id = p_org);
  delete from public.asset_allocations where org_id = p_org;
  delete from public.pool_roles where pool_id in (select id from public.allocation_pools where org_id = p_org);
  update public.allocation_pools set fallback_pool_id = null where org_id = p_org;
  delete from public.allocation_pools where org_id = p_org;
  delete from public.dock_bays where dock_id in (select id from public.docks where org_id = p_org);
  delete from public.docks where org_id = p_org;
  delete from public.asset_hardware_state where asset_id in (select id from public.assets where org_id = p_org);
  delete from public.staff_job_roles where org_id = p_org;
  delete from public.job_roles where org_id = p_org;
  delete from public.kiosks where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('kiosks', c);
  delete from public.shifts where org_id = p_org;
  delete from public.facility_grants where org_id = p_org;
  delete from public.staff_access_periods where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff_access_periods', c);
  delete from public.staff where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff', c);
  delete from public.assets where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('assets', c);
  delete from public.people where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('people', c);
  delete from public.memberships where org_id = p_org;
  delete from public.billing_checkouts where org_id = p_org;
  delete from public.entitlement_grants where org_id = p_org;
  delete from public.facility_entitlements where org_id = p_org;
  delete from public.org_billing where org_id = p_org;
  delete from public.facilities where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('facilities', c);
  delete from public.organizations where id = p_org;
  perform set_config('assettap.org_delete', '', true);
  return n;
end;
$$;

create or replace function public.export_organisation(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown organisation'; end if;
  v := jsonb_build_object(
    'exported_at', now(),
    'organisation', (select to_jsonb(o) from public.organizations o where o.id = p_org),
    'facilities', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at) from public.facilities f where f.org_id = p_org), '[]'),
    'shifts', coalesce((select jsonb_agg(to_jsonb(s)) from public.shifts s where s.org_id = p_org), '[]'),
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'pin_hash' - 'setup_hash' - 'badge_hash') from public.people p where p.org_id = p_org), '[]'),
    'staff', coalesce((select jsonb_agg(to_jsonb(s) - 'pin_hash') from public.staff s where s.org_id = p_org), '[]'),
    'staff_access_periods', coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at) from public.staff_access_periods q where q.org_id = p_org), '[]'),
    'job_roles', coalesce((select jsonb_agg(to_jsonb(r) order by r.sort) from public.job_roles r where r.org_id = p_org), '[]'),
    'staff_job_roles', coalesce((select jsonb_agg(to_jsonb(r)) from public.staff_job_roles r where r.org_id = p_org), '[]'),
    'allocation_pools', coalesce((select jsonb_agg(to_jsonb(p)) from public.allocation_pools p where p.org_id = p_org), '[]'),
    'asset_allocations', coalesce((select jsonb_agg(to_jsonb(a)) from public.asset_allocations a where a.org_id = p_org), '[]'),
    'docks', coalesce((select jsonb_agg(to_jsonb(d)) from public.docks d where d.org_id = p_org), '[]'),
    'equipment_reservations', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at) from public.equipment_reservations r where r.org_id = p_org), '[]'),
    'dock_events', coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from public.dock_events e where e.org_id = p_org), '[]'),
    'assets', coalesce((select jsonb_agg(to_jsonb(a) - 'qr_token' order by a.created_at) from public.assets a where a.org_id = p_org), '[]'),
    'kiosks', coalesce((select jsonb_agg(to_jsonb(k) - 'token_hash' - 'enrol_token_hash') from public.kiosks k where k.org_id = p_org), '[]'),
    'custody', coalesce((select jsonb_agg(to_jsonb(c)) from public.custody c where c.org_id = p_org), '[]'),
    'transfers', coalesce((select jsonb_agg(to_jsonb(t)) from public.transfers t where t.org_id = p_org), '[]'),
    'jobs', coalesce((select jsonb_agg(to_jsonb(j) order by j.created_at) from public.jobs j where j.org_id = p_org), '[]'),
    'job_events', coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from public.job_events e where e.org_id = p_org), '[]'),
    'asset_events', coalesce((select jsonb_agg(to_jsonb(e) - 'idempotency_key' order by e.created_at, e.id) from public.asset_events e where e.org_id = p_org), '[]'),
    'maintenance_plans', coalesce((select jsonb_agg(to_jsonb(m)) from public.maintenance_plans m where m.org_id = p_org), '[]'),
    'maintenance_records', coalesce((select jsonb_agg(to_jsonb(r) order by r.done_at) from public.maintenance_records r where r.org_id = p_org), '[]'),
    'audit_log', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at, l.id) from public.audit_log l where l.org_id = p_org), '[]'),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role)) from public.memberships m where m.org_id = p_org), '[]'));
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_exported', p_org::text);
  return v;
end;
$$;

-- ------------------------------------------------------------------ privileges
-- Everything starts closed; then exactly the manager functions go to signed-in users and exactly the device/staff-door functions go to
-- the server. Helpers are never callable from outside. The renamed original action function is reachable only through the new door.
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = any (array['_access_blocks_new_work', '_alloc_summary', '_allocate_phone', '_allocation_decision', '_asset_allocatable', '_asset_state', '_bay_json', '_custody_dock_gate', '_device_kiosk_ok', '_dock_action', '_dock_candidates', '_dock_clean', '_dock_decorate_lookup', '_dock_drop_invalid', '_dock_events_guard', '_dock_fac', '_expire_reservations', '_hardware_ok', '_install_job_roles', '_live_reservation', '_no_live_claim', '_perform_asset_action_core', '_reservation_guard', '_reservation_json', '_staff_roles_now', '_temp_holder', 'delete_organisation', 'dock_allocation_set', 'dock_assign_bay', 'dock_authorise_unlock', 'dock_clear_bay', 'dock_confirm_collection', 'dock_confirm_return', 'dock_create', 'dock_history', 'dock_overview', 'dock_phone_add', 'dock_phone_replace', 'dock_phone_set_state', 'dock_phone_update', 'dock_pool_save', 'dock_readiness', 'dock_reconcile_resolve', 'dock_record_device_event', 'dock_report_hardware_state', 'dock_reservation_cancel', 'dock_role_save', 'dock_roles_list', 'dock_settings_set', 'dock_staff_role_assign', 'dock_staff_role_remove', 'dock_staff_roles', 'dock_sweep', 'dock_temp_assign', 'dock_temp_revoke', 'export_organisation', 'perform_asset_action']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.sig);
  end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = any (array['dock_roles_list', 'dock_role_save', 'dock_staff_role_assign', 'dock_staff_role_remove', 'dock_staff_roles', 'dock_phone_add', 'dock_phone_update', 'dock_phone_set_state', 'dock_phone_replace', 'dock_pool_save', 'dock_allocation_set', 'dock_temp_assign', 'dock_temp_revoke', 'dock_reservation_cancel', 'dock_reconcile_resolve', 'dock_settings_set', 'dock_create', 'dock_assign_bay', 'dock_clear_bay', 'dock_overview', 'dock_history', 'dock_readiness']) loop
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = any (array['perform_asset_action', 'dock_authorise_unlock', 'dock_record_device_event', 'dock_confirm_collection', 'dock_confirm_return', 'dock_report_hardware_state', 'dock_sweep', 'delete_organisation', 'export_organisation']) loop
    execute format('grant execute on function %s to service_role', r.sig);
  end loop;
end $$;
