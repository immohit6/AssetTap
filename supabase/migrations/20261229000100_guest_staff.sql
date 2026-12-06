-- AssetTap guest staff: agency, temporary and new-starter people with dated, revocable, equipment-limited access (additive).
--
-- Model. A guest is an ordinary staff row (same Employee ID + PIN + optional badge sign-in as everyone) with a category and one or more
-- access PERIODS. Permanent staff are unchanged and need no period. A guest can act only inside an unrevoked period, and only on the
-- equipment categories or items that period lists. Every check runs inside the database, under a per-person lock, at the moment of the action:
-- nothing depends on a scheduled job having revoked anyone.
--   * Expired or revoked guests can never collect, receive a hand-over or report faults on items they do not hold.
--   * They can still RETURN what they hold (return-only sign-in), and a manager can always return items for them. Nothing is ever auto-returned.
--   * A returning agency worker keeps the same person, Employee ID, PIN and history; each new period is an explicit, audited reauthorisation.
--   * A guest becomes permanent by changing the category on the same row, so all history stays attached.
-- Managers: owner, org_admin and facility_manager get the new permission manage_guests; a new facility-scoped role, shift_coordinator,
-- has only view + manage_guests and exists only when an owner or administrator gives it (explicit delegation).
-- No hardware, device or IoT objects are added here.

-- ------------------------------------------------------------------ who is a guest
alter table public.staff
  add column category text not null default 'permanent' check (category in ('permanent', 'agency', 'temporary', 'new_starter')),
  add column agency_name text check (agency_name is null or char_length(btrim(agency_name)) between 1 and 80),
  add column converted_at timestamptz,
  add constraint staff_agency_name_required check (category <> 'agency' or agency_name is not null);

-- ------------------------------------------------------------------ access periods (the authorisation record)
create table public.staff_access_periods (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  staff_id uuid not null,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  preset text not null check (preset in ('8h', '12h', '24h', '7d', 'custom')),
  allowed_categories text[] not null default '{}',     -- lower-cased, trimmed
  allowed_asset_ids uuid[] not null default '{}',
  reason text check (reason is null or char_length(reason) <= 300),
  authorised_by uuid not null,
  authorised_by_email text,
  created_at timestamptz not null default now(),
  extended_count integer not null default 0,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text check (revoke_reason is null or char_length(revoke_reason) <= 300),
  check (expires_at > starts_at),
  check (extract(epoch from (expires_at - starts_at)) <= 7776000),   -- 90 days: longer than that is a permanent member of staff
  check (cardinality(allowed_categories) + cardinality(allowed_asset_ids) > 0),   -- restricted equipment always needs explicit authorisation
  check (cardinality(allowed_categories) <= 20 and cardinality(allowed_asset_ids) <= 50),
  foreign key (staff_id, facility_id) references public.staff (id, facility_id),
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index staff_access_periods_staff_idx on public.staff_access_periods (staff_id, expires_at desc);
create index staff_access_periods_staff_fk on public.staff_access_periods (staff_id, facility_id);
create index staff_access_periods_facility_idx on public.staff_access_periods (facility_id, org_id);
alter table public.staff_access_periods enable row level security;
revoke all on public.staff_access_periods from public, anon, authenticated, service_role;   -- read and written only by the functions below

-- History is kept: a period is never deleted or re-pointed; it can be extended or ended, and ending is set once.
create function public._access_period_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  -- Only the controlled whole-organisation deletion (delete_organisation) may remove periods, like the other ledgers.
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'Access history cannot be deleted'; end if;
  if (to_jsonb(new) - 'expires_at' - 'extended_count' - 'revoked_at' - 'revoked_by' - 'revoke_reason' - 'allowed_categories' - 'allowed_asset_ids')
     is distinct from (to_jsonb(old) - 'expires_at' - 'extended_count' - 'revoked_at' - 'revoked_by' - 'revoke_reason' - 'allowed_categories' - 'allowed_asset_ids') then
    raise exception 'Only the end time, the equipment list and revocation of an access period can change';
  end if;
  if old.revoked_at is not null and (new.revoked_at is distinct from old.revoked_at or new.expires_at is distinct from old.expires_at) then
    raise exception 'A revoked access period cannot be changed';
  end if;
  return new;
end;
$$;
create trigger staff_access_periods_guard before update or delete on public.staff_access_periods
  for each row execute function public._access_period_guard();
create trigger staff_access_periods_no_truncate before truncate on public.staff_access_periods
  for each statement execute function public._access_period_guard();

-- ------------------------------------------------------------------ roles and permissions
alter table public.memberships drop constraint memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role in ('owner', 'org_admin', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator'));
alter table public.role_permissions drop constraint if exists role_permissions_role_check;
alter table public.role_permissions add constraint role_permissions_role_check
  check (role in ('owner', 'org_admin', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator'));
insert into public.role_permissions (role, permission) values
  ('owner', 'manage_guests'), ('org_admin', 'manage_guests'), ('facility_manager', 'manage_guests'),
  ('shift_coordinator', 'view'), ('shift_coordinator', 'manage_guests');

create or replace function public.facilities_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.facility_id from public.facility_grants g
    join public.memberships m on m.user_id = g.user_id and m.org_id = g.org_id
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where g.user_id = (select auth.uid())
     and m.role in ('facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator') and public._mfa_ok();
$$;

create or replace function public.set_member_role(p_org uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_caller uuid := (select auth.uid());
  v_caller_role text;
  v_old text;
begin
  perform public._require_permission(p_org, null, 'manage_members');
  if p_role is null or p_role not in ('owner', 'org_admin', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor', 'shift_coordinator') then raise exception 'Unknown role'; end if;
  if p_user = v_caller then raise exception 'You can''t change your own role'; end if;
  select role into v_caller_role from public.memberships where user_id = v_caller and org_id = p_org;
  select role into v_old from public.memberships where user_id = p_user and org_id = p_org for update;
  if v_old is null then raise exception 'That person is not a member of this organisation'; end if;
  if (p_role in ('owner', 'org_admin') or v_old in ('owner', 'org_admin')) and v_caller_role <> 'owner' then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  update public.memberships set role = p_role where user_id = p_user and org_id = p_org;
  perform public._audit(p_org, null, 'member_role_changed', p_user, v_old || ' to ' || p_role);
end;
$$;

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
  'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted', 'guest_equipment_changed'));

alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto', 'guest_access_ended'));

-- ------------------------------------------------------------------ the access rules (one place)
-- The access period that lets this person act right now, if any.
create function public._staff_period(p_staff uuid, p_now timestamptz) returns public.staff_access_periods
language sql stable security definer set search_path = public, pg_temp
as $$
  select p.* from public.staff_access_periods p
   where p.staff_id = p_staff and p.revoked_at is null and p.starts_at <= p_now and p_now < p.expires_at
   order by p.expires_at desc limit 1;
$$;

-- permanent | active | scheduled | expired | revoked   (anything but permanent/active cannot start new work)
create function public._staff_access_state(p_staff uuid, p_now timestamptz) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  p public.staff_access_periods;
begin
  select * into s from public.staff where id = p_staff;
  if s.id is null then return 'expired'; end if;
  if s.category = 'permanent' then return 'permanent'; end if;
  p := public._staff_period(p_staff, p_now);
  if p.id is not null then return 'active'; end if;
  if exists (select 1 from public.staff_access_periods x where x.staff_id = p_staff and x.revoked_at is null and x.starts_at > p_now) then return 'scheduled'; end if;
  select x.* into p from public.staff_access_periods x where x.staff_id = p_staff order by x.expires_at desc, x.created_at desc limit 1;
  if p.id is not null and p.revoked_at is not null then return 'revoked'; end if;
  return 'expired';
end;
$$;

-- May this person take (collect, be handed, or be given) this item right now? Permanent staff: yes (unchanged behaviour).
create function public._staff_may_handle(p_staff uuid, p_asset uuid, p_now timestamptz) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  p public.staff_access_periods;
  a public.assets;
begin
  select * into s from public.staff where id = p_staff;
  if s.id is null or not s.active then return false; end if;
  if s.category = 'permanent' then return true; end if;
  p := public._staff_period(p_staff, p_now);
  if p.id is null then return false; end if;
  select * into a from public.assets where id = p_asset and facility_id = s.facility_id;
  if a.id is null then return false; end if;
  return a.id = any (p.allowed_asset_ids) or (btrim(a.category) <> '' and lower(btrim(a.category)) = any (p.allowed_categories));
end;
$$;

-- One lock per person: a collect, a revoke and an extend can never interleave, so "revoked" means revoked for the very next request.
create function public._guest_lock(p_staff uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$ select pg_advisory_xact_lock(hashtextextended('assettap:guest:' || p_staff::text, 0)) $$;

-- Backstop at the data layer: whatever code path creates custody for a guest, the access rules are checked again at insert time.
create function public._custody_guest_gate() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.staff s where s.id = new.staff_id and s.category <> 'permanent')
     and not public._staff_may_handle(new.staff_id, new.asset_id, clock_timestamp()) then
    raise exception 'This person''s access does not allow them to hold this item' using errcode = 'P0001', hint = 'guest_access';
  end if;
  return new;
end;
$$;
create trigger custody_guest_gate before insert on public.custody for each row execute function public._custody_guest_gate();

-- ------------------------------------------------------------------ validation helpers for the manager functions
create function public._guest_check_window(p_starts timestamptz, p_expires timestamptz, p_preset text) returns void
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if p_preset is null or p_preset not in ('8h', '12h', '24h', '7d', 'custom') then raise exception 'Choose how long access lasts'; end if;
  if p_starts is null or p_expires is null then raise exception 'Choose when access starts and ends'; end if;
  if p_starts < now() - interval '10 minutes' then raise exception 'Access cannot start in the past'; end if;
  if p_starts > now() + interval '60 days' then raise exception 'Access cannot start more than 60 days from now'; end if;
  if extract(epoch from (p_expires - p_starts)) < 900 then raise exception 'Access must last at least 15 minutes'; end if;
  if extract(epoch from (p_expires - p_starts)) > 7776000 then raise exception 'Guest access can last at most 90 days. Make them permanent staff instead'; end if;
end;
$$;

create function public._guest_equipment(p_facility uuid, p_cats text[], p_assets uuid[], out o_cats text[], out o_assets uuid[])
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_n integer;
begin
  select coalesce(array_agg(distinct lower(btrim(c))), '{}') into o_cats from unnest(coalesce(p_cats, '{}')) c where btrim(c) <> '';
  select coalesce(array_agg(distinct x), '{}') into o_assets from unnest(coalesce(p_assets, '{}')) x;
  if exists (select 1 from unnest(o_cats) c where char_length(c) > 60 or c ~ '[[:cntrl:]]') then raise exception 'Invalid equipment category'; end if;
  if cardinality(o_cats) + cardinality(o_assets) = 0 then raise exception 'Choose at least one equipment category or item'; end if;
  if cardinality(o_cats) > 20 or cardinality(o_assets) > 50 then raise exception 'Too many categories or items chosen'; end if;
  select count(*) into v_n from public.assets where id = any (o_assets) and facility_id = p_facility and status <> 'retired';
  if v_n <> cardinality(o_assets) then raise exception 'One of the chosen items is not at this facility'; end if;
end;
$$;

-- ------------------------------------------------------------------ staff-facing sign-in, with the access rules inside
create or replace function public.perform_asset_action(
  p_action text,
  p_employee_ref text,
  p_pin_hash text,
  p_idempotency_key text,
  p_source_key text,
  p_qr_token text default null,
  p_kiosk_id uuid default null,
  p_asset_id uuid default null,
  p_note text default null,
  p_to_ref text default null
) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_kiosk public.kiosks;
  v_asset public.assets;
  v_fac public.facilities;
  v_staff public.staff;
  v_person public.people;
  v_open public.custody;
  v_existing public.asset_events;
  v_source text;
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
  v_blocked jsonb;
  v_state text;
  v_result jsonb;
  v_event_type text;
  v_constraint text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
  v_expected_type text;
  v_tr public.transfers;
  v_guest boolean := false;
  v_access text := 'permanent';
  v_return_only boolean := false;
  v_period public.staff_access_periods;
  v_holder boolean;
begin
  if p_action is null or p_action not in ('lookup', 'collect', 'return', 'report_fault', 'offer_transfer', 'accept_transfer', 'decline_transfer', 'cancel_transfer') then
    return public._fail('bad_request', 'Unknown action.');
  end if;
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if (p_qr_token is null) = (p_kiosk_id is null) then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if p_action <> 'lookup' and (p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128) then
    return public._fail('bad_request', 'Invalid request.');
  end if;

  if p_qr_token is not null then
    select * into v_asset from public.assets where qr_token = p_qr_token;
    if v_asset.id is null then
      return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
    end if;
    v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  else
    select * into v_kiosk from public.kiosks
      where id = p_kiosk_id and revoked_at is null and token_hash is not null;
    if v_kiosk.id is null then
      return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
    end if;
    v_source := 'kiosk:' || v_kiosk.id::text;
    if p_action <> 'lookup' then
      select * into v_asset from public.assets where id = p_asset_id and facility_id = v_kiosk.facility_id;
      if v_asset.id is null then return public._fail('bad_request', 'Item not found.'); end if;
    end if;
  end if;

  select * into v_fac from public.facilities
    where id = coalesce(v_asset.facility_id, v_kiosk.facility_id);

  -- Serialise attempts per source, then per ID (always in that order), so parallel guesses cannot slip past a counter
  -- and one slow person never holds up the rest of the facility.
  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  perform pg_advisory_xact_lock(hashtextextended('assettap:id:' || v_fac.id::text || ':' || v_emp, 0));
  v_now := clock_timestamp();

  if random() < 0.02 then
    delete from public.pin_attempts where id in (
      select id from public.pin_attempts where created_at < v_now - interval '30 days'
      order by id limit 500 for update skip locked);
  end if;

  v_blocked := public._signin_blocked(v_fac.id, v_source, v_emp, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and lower(p.employee_ref) = v_emp;
  if v_person.id is null or v_person.credential_state <> 'active' or v_person.pin_hash is distinct from p_pin_hash then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, false, v_emp);
    return public._fail('invalid_pin', 'That ID or PIN didn''t work. Check both and try again. If you haven''t set up a PIN yet, use "Set up my PIN".');
  end if;
  select * into v_staff from public.staff where person_id = v_person.id and facility_id = v_fac.id and active;
  insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, true, v_emp);

  -- Guests: the lock comes BEFORE the access check and before any asset row is locked (source, ID, person, asset: always in that order).
  v_guest := v_staff.category <> 'permanent';
  if v_guest then
    perform public._guest_lock(v_staff.id);
    v_now := clock_timestamp();
    v_access := public._staff_access_state(v_staff.id, v_now);
    if v_access = 'scheduled' then
      return public._fail('access_not_started', 'Your access hasn''t started yet. Ask a manager.');
    end if;
    v_return_only := v_access in ('expired', 'revoked');
    if v_access = 'active' then v_period := public._staff_period(v_staff.id, v_now); end if;
  end if;

  if p_action = 'lookup' and p_kiosk_id is not null then
    return jsonb_build_object(
      'ok', true, 'action', 'lookup', 'staff_name', v_staff.display_name, 'facility_name', v_fac.name,
      'timezone', v_fac.timezone, 'return_only', v_return_only, 'access_expires_at', v_period.expires_at,
      'held', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
                                            'short_code', a.short_code, 'checked_out_at', c.checked_out_at)
                         order by c.checked_out_at)
        from public.custody c join public.assets a on a.id = c.asset_id
        where c.staff_id = v_staff.id and c.returned_at is null), '[]'::jsonb),
      'available', case when v_return_only then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
                                            'short_code', a.short_code) order by a.name)
        from public.assets a where a.facility_id = v_fac.id and a.status = 'available'
          and (not v_guest or public._staff_may_handle(v_staff.id, a.id, v_now))
          and not public._inspection_blocked(a.id, v_now)), '[]'::jsonb) end,
      'incoming', case when v_return_only then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('transfer_id', t.id, 'asset_id', a.id, 'name', a.name, 'short_code', a.short_code,
                                            'from_name', fs.display_name, 'expires_at', t.expires_at) order by t.requested_at)
        from public.transfers t join public.assets a on a.id = t.asset_id join public.staff fs on fs.id = t.from_staff_id
        where t.to_staff_id = v_staff.id and t.status = 'pending' and t.expires_at > v_now
          and (not v_guest or public._staff_may_handle(v_staff.id, a.id, v_now))), '[]'::jsonb) end,
      'outgoing', coalesce((
        select jsonb_agg(jsonb_build_object('transfer_id', t.id, 'asset_id', a.id, 'name', a.name, 'short_code', a.short_code,
                                            'to_name', ts.display_name, 'expires_at', t.expires_at) order by t.requested_at)
        from public.transfers t join public.assets a on a.id = t.asset_id join public.staff ts on ts.id = t.to_staff_id
        where t.from_staff_id = v_staff.id and t.status = 'pending' and t.expires_at > v_now), '[]'::jsonb));
  end if;

  if p_action = 'lookup' then
    select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
    select * into v_tr from public.transfers where asset_id = v_asset.id and status = 'pending' and expires_at > v_now;
    v_state := case
      when v_asset.status = 'retired' then 'retired'
      when v_asset.status = 'missing' then 'missing'
      when v_asset.status = 'faulty' then 'faulty'
      when v_asset.status = 'checked_out' and v_tr.id is not null and v_tr.to_staff_id = v_staff.id then 'transfer_offered_to_you'
      when v_asset.status = 'checked_out' and v_open.staff_id = v_staff.id then 'held_by_you'
      when v_asset.status = 'checked_out' then 'held_by_other'
      when v_asset.status = 'available' and public._inspection_blocked(v_asset.id, v_now) then 'inspection_due'
      else 'available' end;
    if v_guest and v_state <> 'held_by_you' then
      if v_return_only then
        return public._fail('access_ended', 'Your access has ended, so you can only return equipment you are holding. Ask a manager if you need more time.');
      elsif not public._staff_may_handle(v_staff.id, v_asset.id, v_now) then
        return public._fail('not_permitted', 'You haven''t been authorised to use this item. Ask a manager.');
      end if;
    end if;
    return jsonb_build_object(
      'ok', true, 'action', 'lookup', 'staff_name', v_staff.display_name, 'state', v_state,
      'facility_name', v_fac.name, 'timezone', v_fac.timezone, 'return_only', v_return_only,
      'asset', jsonb_build_object('id', v_asset.id, 'name', v_asset.name, 'short_code', v_asset.short_code),
      'transfer', case
        when v_tr.id is null then null
        when v_tr.to_staff_id = v_staff.id then jsonb_build_object('id', v_tr.id, 'direction', 'incoming', 'expires_at', v_tr.expires_at,
          'other_name', (select display_name from public.staff where id = v_tr.from_staff_id))
        when v_tr.from_staff_id = v_staff.id then jsonb_build_object('id', v_tr.id, 'direction', 'outgoing', 'expires_at', v_tr.expires_at,
          'other_name', (select display_name from public.staff where id = v_tr.to_staff_id))
        else null end);
  end if;

  select * into v_asset from public.assets
    where id = v_asset.id and (p_qr_token is null or qr_token = p_qr_token) for update;
  if v_asset.id is null then
    return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
  end if;

  v_expected_type := case p_action when 'collect' then 'collected' when 'return' then 'returned' when 'report_fault' then 'fault_reported'
    when 'offer_transfer' then 'transfer_requested' when 'accept_transfer' then 'transferred'
    when 'decline_transfer' then 'transfer_declined' else 'transfer_cancelled' end;
  select * into v_existing from public.asset_events
    where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id
       and v_existing.type = v_expected_type and v_existing.response is not null then
      return v_existing.response || jsonb_build_object('staff_name', v_staff.display_name);   -- the name is joined in at read time
    end if;
    return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
  end if;

  select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
  v_now := greatest(v_now, coalesce(v_open.checked_out_at, v_now));
  perform public._expire_pending_transfers(v_asset.id, v_now);       -- hand-overs nobody answered in time end here, under the asset lock

  -- Guest rules, under the person lock and the asset lock. Returns and ending your own hand-over offers always work.
  if v_guest and p_action not in ('return', 'cancel_transfer', 'decline_transfer') then
    v_holder := coalesce(v_open.staff_id = v_staff.id, false);
    if v_return_only then
      if not (p_action = 'report_fault' and v_holder) then
        return public._fail('access_ended', 'Your access has ended, so you can only return equipment you are holding. Ask a manager if you need more time.');
      end if;
    elsif not v_holder and not public._staff_may_handle(v_staff.id, v_asset.id, v_now) then
      return public._fail('not_permitted', 'You haven''t been authorised to use this item. Ask a manager.');
    end if;
  end if;

  begin
    if p_action in ('offer_transfer', 'accept_transfer', 'decline_transfer', 'cancel_transfer') then
      return public._transfer_step(p_action, v_fac, v_asset, v_staff, v_open, p_to_ref, v_kiosk.id, p_idempotency_key, v_note, v_now);
    end if;
    if p_action = 'collect' then
      if v_asset.status = 'retired' then
        return public._fail('retired', 'This item has been retired.');
      elsif v_asset.status = 'faulty' then
        return public._fail('faulty', 'This item is reported faulty and can''t be collected until a manager clears it.');
      elsif v_asset.status = 'missing' then
        return public._fail('missing', 'This item is reported missing. If you have found it, please tell a manager.');
      elsif v_asset.status = 'checked_out' then
        if v_open.staff_id = v_staff.id then
          return public._fail('already_yours', 'You already have this item.');
        end if;
        return public._fail('already_collected', 'Someone else has already collected this item.');
      end if;
      if public._inspection_blocked(v_asset.id, v_now) then
        return public._fail('inspection_due', 'This item is overdue for a safety check and can''t be collected until a manager records it. Please tell a manager.');
      end if;
      insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, due_at)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_now, public._compute_due_at(v_asset.facility_id, v_now));
      update public.assets set status = 'checked_out', updated_at = v_now where id = v_asset.id;
      v_event_type := 'collected';

    elsif p_action = 'return' then
      if v_asset.status <> 'checked_out' or v_open.staff_id is distinct from v_staff.id then
        return public._fail('not_holder', 'You are not holding this item, so you can''t return it.');
      end if;
      perform public._end_pending_transfer(v_asset.id, 'cancelled', 'system', null, v_now);
      update public.custody set returned_at = v_now where id = v_open.id;
      update public.assets set status = 'available', updated_at = v_now where id = v_asset.id;
      v_event_type := 'returned';

    else
      if v_asset.status = 'retired' then
        return public._fail('retired', 'This item has been retired.');
      elsif v_asset.status = 'faulty' then
        return public._fail('already_faulty', 'This item has already been reported faulty.');
      elsif v_asset.status = 'missing' then
        return public._fail('missing', 'This item is reported missing. If you have found it, please tell a manager.');
      elsif v_asset.status = 'checked_out' then
        if v_open.staff_id is distinct from v_staff.id then
          return public._fail('checked_out_other', 'This item is checked out. Ask the person holding it, or a manager.');
        end if;
        perform public._end_pending_transfer(v_asset.id, 'cancelled', 'system', null, v_now);
        update public.custody set returned_at = v_now where id = v_open.id;
        insert into public.asset_events (org_id, facility_id, asset_id, staff_id, kiosk_id, type, note)
          values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_kiosk.id, 'returned',
                  'Returned with fault report');
      end if;
      update public.assets set status = 'faulty', updated_at = v_now where id = v_asset.id;
      v_event_type := 'fault_reported';
    end if;

    v_result := jsonb_build_object(
      'ok', true, 'action', p_action, 'at', v_now, 'timezone', v_fac.timezone,
      'facility_name', v_fac.name, 'staff_name', v_staff.display_name,
      'asset', jsonb_build_object('id', v_asset.id, 'name', v_asset.name, 'short_code', v_asset.short_code));

    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, kiosk_id, type, note,
                                     idempotency_key, response, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_kiosk.id, v_event_type,
              v_note, p_idempotency_key, v_result - 'staff_name', v_now);   -- names are not written into the permanent record
    return v_result;

  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'transfers_one_pending_per_asset' then
      return public._fail('transfer_pending', 'A hand-over for this item is already waiting.');
    end if;
    if v_constraint = 'custody_one_open_per_asset' then
      return public._fail('already_collected', 'Someone else has already collected this item.');
    end if;
    if v_constraint = 'asset_events_facility_id_idempotency_key_key' then
      select * into v_existing from public.asset_events
        where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
      if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id
         and v_existing.type = v_expected_type and v_existing.response is not null then
        return v_existing.response || jsonb_build_object('staff_name', v_staff.display_name);   -- the name is joined in at read time
      end if;
      return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
    end if;
    raise;
  end;
end;
$$;

-- A hand-over can only be offered to someone who could collect that item themselves (same generic answer as "not found").
create or replace function public._transfer_step(
  p_action text, p_fac public.facilities, p_asset public.assets, p_staff public.staff, p_open public.custody,
  p_to_ref text, p_kiosk uuid, p_key text, p_note text, p_now timestamptz
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_tr public.transfers;
  v_to public.staff;
  v_to_name text;
  v_ref text := lower(btrim(coalesce(p_to_ref, '')));
  v_result jsonb;
  v_type text;
  v_related uuid;
  v_event_staff uuid;
  v_info jsonb := null;
begin
  select * into v_tr from public.transfers where asset_id = p_asset.id and status = 'pending';

  if p_action = 'offer_transfer' then
    if p_asset.status <> 'checked_out' or p_open.staff_id is distinct from p_staff.id then
      return public._fail('not_holder', 'You are not holding this item, so you can''t hand it over.');
    end if;
    if v_tr.id is not null then return public._fail('transfer_pending', 'A hand-over for this item is already waiting.'); end if;
    if v_ref !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' then
      return public._fail('receiver_unknown', 'We couldn''t find a colleague with that Employee ID who is ready to sign in.');
    end if;
    select s.* into v_to from public.staff s join public.people pe on pe.id = s.person_id
      where s.facility_id = p_fac.id and s.active and pe.org_id = p_fac.org_id and lower(pe.employee_ref) = v_ref and pe.credential_state = 'active';
    if v_to.id is null or (v_to.category <> 'permanent' and not public._staff_may_handle(v_to.id, p_asset.id, p_now)) then
      return public._fail('receiver_unknown', 'We couldn''t find a colleague with that Employee ID who is ready to sign in.');
    end if;
    if v_to.id = p_staff.id then return public._fail('receiver_is_you', 'You already have this item.'); end if;
    insert into public.transfers (org_id, facility_id, asset_id, from_staff_id, to_staff_id, requested_at, expires_at)
      values (p_fac.org_id, p_fac.id, p_asset.id, p_staff.id, v_to.id, p_now, p_now + interval '30 minutes') returning * into v_tr;
    v_type := 'transfer_requested'; v_event_staff := p_staff.id; v_related := v_to.id; v_to_name := v_to.display_name;
    v_info := jsonb_build_object('id', v_tr.id, 'direction', 'outgoing', 'expires_at', v_tr.expires_at, 'other_name', v_to_name);

  elsif p_action = 'cancel_transfer' then
    if v_tr.id is null or v_tr.from_staff_id <> p_staff.id then return public._fail('no_transfer', 'There is no hand-over from you waiting for this item.'); end if;
    update public.transfers set status = 'cancelled', resolved_at = p_now, resolved_by = 'giver' where id = v_tr.id;
    v_type := 'transfer_cancelled'; v_event_staff := p_staff.id; v_related := v_tr.to_staff_id;

  elsif p_action = 'decline_transfer' then
    if v_tr.id is null or v_tr.to_staff_id <> p_staff.id then return public._fail('no_transfer', 'There is no hand-over waiting for you for this item.'); end if;
    update public.transfers set status = 'declined', resolved_at = p_now, resolved_by = 'receiver' where id = v_tr.id;
    v_type := 'transfer_declined'; v_event_staff := p_staff.id; v_related := v_tr.from_staff_id;

  else  -- accept_transfer
    if v_tr.id is null or v_tr.to_staff_id <> p_staff.id then return public._fail('no_transfer', 'There is no hand-over waiting for you for this item.'); end if;
    if p_asset.status <> 'checked_out' or p_open.staff_id is distinct from v_tr.from_staff_id then
      update public.transfers set status = 'cancelled', resolved_at = p_now, resolved_by = 'system' where id = v_tr.id;
      return public._fail('no_transfer', 'That hand-over is no longer available.');
    end if;
    update public.custody set returned_at = p_now where id = p_open.id;
    insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, due_at)
      values (p_asset.org_id, p_asset.facility_id, p_asset.id, p_staff.id, p_now, public._compute_due_at(p_asset.facility_id, p_now));
    update public.transfers set status = 'accepted', resolved_at = p_now, resolved_by = 'receiver' where id = v_tr.id;
    v_type := 'transferred'; v_event_staff := p_staff.id; v_related := v_tr.from_staff_id;
  end if;

  v_result := jsonb_build_object(
    'ok', true, 'action', p_action, 'at', p_now, 'timezone', p_fac.timezone, 'facility_name', p_fac.name, 'staff_name', p_staff.display_name,
    'asset', jsonb_build_object('id', p_asset.id, 'name', p_asset.name, 'short_code', p_asset.short_code));
  if v_info is not null then v_result := v_result || jsonb_build_object('transfer', v_info); end if;
  insert into public.asset_events (org_id, facility_id, asset_id, staff_id, related_staff_id, kiosk_id, type, note, idempotency_key, response, created_at)
    values (p_asset.org_id, p_asset.facility_id, p_asset.id, v_event_staff, v_related, p_kiosk, v_type, p_note, p_key,
            (v_result - 'staff_name') #- '{transfer,other_name}', p_now);     -- no names in the permanent record
  return v_result;
end;
$$;

-- A manager moving an item to someone: the receiver must be allowed to hold it (person lock first, then the asset: same order as sign-in).
create or replace function public.manager_transfer(p_asset_id uuid, p_to_staff_id uuid, p_note text default null) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_asset public.assets;
  v_open public.custody;
  v_to public.staff;
  v_user uuid := (select auth.uid());
  v_now timestamptz := clock_timestamp();
begin
  select * into v_asset from public.assets where id = p_asset_id;
  perform public._require_permission(v_asset.org_id, v_asset.facility_id, 'manage_assets');
  perform public._guest_lock(p_to_staff_id);
  select * into v_asset from public.assets where id = p_asset_id for update;
  if v_asset.status <> 'checked_out' then raise exception 'This item is not checked out'; end if;
  select * into v_to from public.staff where id = p_to_staff_id and facility_id = v_asset.facility_id and active;
  if v_to.id is null then raise exception 'Choose an active staff member from this facility'; end if;
  if not public._staff_may_handle(v_to.id, v_asset.id, clock_timestamp()) then
    raise exception 'That person''s access does not allow them to hold this item';
  end if;
  select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
  if v_open.staff_id = v_to.id then raise exception 'That person already has this item'; end if;
  v_now := greatest(v_now, v_open.checked_out_at);
  perform public._end_pending_transfer(v_asset.id, 'cancelled', 'manager', v_user, v_now);
  update public.custody set returned_at = v_now where id = v_open.id;
  insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, due_at)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_to.id, v_now, public._compute_due_at(v_asset.facility_id, v_now));
  insert into public.asset_events (org_id, facility_id, asset_id, staff_id, related_staff_id, actor_user_id, type, note, created_at)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_to.id, v_open.staff_id, v_user, 'transferred',
            coalesce(nullif(left(trim(coalesce(p_note, '')), 200), ''), 'Moved by a manager'), v_now);
  perform public._audit(v_asset.org_id, v_asset.facility_id, 'transfer_forced', v_asset.id, 'Item moved to another person by a manager');
end;
$$;

-- Setting a first PIN is allowed before access starts, never after it has ended or been revoked.
create or replace function public.complete_pin_setup(
  p_facility_id uuid, p_employee_ref text, p_setup_hash text, p_pin_hash text, p_source_key text
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_person public.people;
  v_staff public.staff;
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
  v_source text := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  v_now timestamptz;
  v_blocked jsonb;
begin
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_setup_hash is null or p_setup_hash !~ '^[0-9a-f]{64}$'
     or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then return public._fail('bad_request', 'Invalid request.'); end if;

  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  perform pg_advisory_xact_lock(hashtextextended('assettap:id:' || v_fac.id::text || ':' || v_emp, 0));
  v_now := clock_timestamp();
  v_blocked := public._signin_blocked(v_fac.id, v_source, v_emp, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and lower(p.employee_ref) = v_emp for update of p;
  if v_person.id is not null then
    select * into v_staff from public.staff where person_id = v_person.id and facility_id = v_fac.id and active;
  end if;
  if v_person.id is null or v_person.setup_hash is distinct from p_setup_hash
     or v_person.setup_expires_at is null or v_person.setup_expires_at < v_now
     or (v_staff.category <> 'permanent' and public._staff_access_state(v_staff.id, v_now) in ('expired', 'revoked')) then
    insert into public.pin_attempts (facility_id, source_key, success, subject, kind) values (v_fac.id, v_source, false, v_emp, 'setup');
    return public._fail('setup_invalid', 'That ID or setup code didn''t work, or the code has expired. Ask a manager for a new one.');
  end if;

  update public.people
     set pin_hash = p_pin_hash, credential_state = 'active', pepper_version = 1, pin_set_at = v_now,
         setup_hash = null, setup_expires_at = null
   where id = v_person.id;
  insert into public.pin_attempts (facility_id, source_key, success, subject, kind) values (v_fac.id, v_source, true, v_emp, 'setup');
  return jsonb_build_object('ok', true);
end;
$$;

-- A guest is registered for one facility at a time; a second facility needs its own authorisation (guest_reauthorise).
create or replace function public.assign_staff_to_facility(p_staff_id uuid, p_facility_id uuid) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_src public.staff;
  v_dst public.facilities;
  v_id uuid;
begin
  select * into v_src from public.staff where id = p_staff_id;
  perform public._require_permission(v_src.org_id, v_src.facility_id, 'manage_staff');
  select * into v_dst from public.facilities where id = p_facility_id;
  if v_dst.id is null or v_dst.org_id is distinct from v_src.org_id then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_dst.org_id, v_dst.id, 'manage_staff');
  if not v_src.active then raise exception 'Reactivate this person before assigning them to another facility'; end if;
  if v_src.category <> 'permanent' then raise exception 'Guest staff are authorised for one facility at a time. Use "Reauthorise" for the other facility'; end if;
  if exists (select 1 from public.staff where person_id = v_src.person_id and facility_id = v_dst.id) then
    raise exception 'That person already works at this facility';
  end if;
  insert into public.staff (org_id, facility_id, display_name, person_id) values (v_src.org_id, v_dst.id, v_src.display_name, v_src.person_id) returning id into v_id;
  perform public._audit(v_dst.org_id, v_dst.id, 'staff_assigned', v_id, left(v_src.display_name, 80));
  return v_id;
end;
$$;

-- ------------------------------------------------------------------ manager functions
-- Add a guest: a new person with a generated Employee ID and a manager-issued single-use setup code (hash only), plus the first access period.
-- p_category 'permanent' registers a normal member of staff quickly (no period) and needs manage_staff; the three guest categories need manage_guests.
create function public.guest_register(
  p_facility uuid, p_name text, p_category text, p_agency text, p_employee_ref text, p_setup_hash text,
  p_starts_at timestamptz, p_expires_at timestamptz, p_preset text, p_categories text[], p_asset_ids uuid[], p_reason text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_name text := btrim(coalesce(p_name, ''));
  v_agency text := nullif(btrim(coalesce(p_agency, '')), '');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_person uuid;
  v_staff uuid;
  v_cats text[];
  v_assets uuid[];
begin
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null or v_fac.archived_at is not null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_category is null or p_category not in ('permanent', 'agency', 'temporary', 'new_starter') then raise exception 'Choose a staff category'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, case when p_category = 'permanent' then 'manage_staff' else 'manage_guests' end);
  if char_length(v_name) not between 1 and 80 or v_name ~ '[[:cntrl:]]' then raise exception 'Enter the person''s full name (up to 80 characters)'; end if;
  if p_category = 'agency' and v_agency is null then raise exception 'Enter the agency name'; end if;
  if p_category <> 'agency' then v_agency := null; end if;
  if v_agency is not null and (char_length(v_agency) > 80 or v_agency ~ '[[:cntrl:]]') then raise exception 'Agency name can be up to 80 characters'; end if;
  if v_reason is not null and (char_length(v_reason) > 300 or v_reason ~ '[[:cntrl:]]') then raise exception 'Notes can be up to 300 characters'; end if;
  if p_employee_ref is null or p_employee_ref !~ '^G-[A-HJ-NP-Z2-9]{6}$' then raise exception 'Invalid guest Employee ID'; end if;   -- generated by the server, never typed
  if p_setup_hash is null or p_setup_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid setup code'; end if;

  if p_category <> 'permanent' then
    perform public._guest_check_window(p_starts_at, p_expires_at, p_preset);
    select o_cats, o_assets into v_cats, v_assets from public._guest_equipment(v_fac.id, p_categories, p_asset_ids);
  end if;

  insert into public.people (org_id, employee_ref, credential_state, setup_hash, setup_expires_at)
    values (v_fac.org_id, p_employee_ref, 'setup_pending', p_setup_hash,
            case when p_category = 'permanent' then now() + interval '7 days' else least(now() + interval '7 days', p_expires_at) end)
    returning id into v_person;
  insert into public.staff (org_id, facility_id, display_name, person_id, category, agency_name)
    values (v_fac.org_id, v_fac.id, v_name, v_person, p_category, v_agency) returning id into v_staff;
  if p_category <> 'permanent' then
    insert into public.staff_access_periods (org_id, facility_id, staff_id, starts_at, expires_at, preset, allowed_categories, allowed_asset_ids, reason, authorised_by, authorised_by_email)
      values (v_fac.org_id, v_fac.id, v_staff, p_starts_at, p_expires_at, p_preset, v_cats, v_assets, v_reason, (select auth.uid()), public._actor_email());
  end if;
  perform public._audit(v_fac.org_id, v_fac.id, 'guest_registered', v_staff,
    p_category || coalesce(' (' || v_agency || ')', '') || case when p_category <> 'permanent' then ' until ' || to_char(p_expires_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"') else '' end);
  return jsonb_build_object('staff_id', v_staff, 'employee_ref', p_employee_ref, 'starts_at', p_starts_at, 'expires_at', p_expires_at);
end;
$$;

-- Returning agency worker (or anyone whose access has ended): a new, explicit period on the SAME person. Keeps ID, PIN and history.
-- p_facility may name another facility in the same organisation; the person gets a guest row there if they have none.
create function public.guest_reauthorise(
  p_staff uuid, p_facility uuid, p_starts_at timestamptz, p_expires_at timestamptz, p_preset text,
  p_categories text[], p_asset_ids uuid[], p_reason text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_src public.staff;
  v_dst public.facilities;
  v_staff public.staff;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_cats text[];
  v_assets uuid[];
  v_new uuid;
begin
  select * into v_src from public.staff where id = p_staff;
  if v_src.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_src.org_id, v_src.facility_id, 'manage_guests');
  select * into v_dst from public.facilities where id = coalesce(p_facility, v_src.facility_id);
  if v_dst.id is null or v_dst.org_id is distinct from v_src.org_id or v_dst.archived_at is not null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_dst.org_id, v_dst.id, 'manage_guests');
  if v_src.category = 'permanent' then raise exception 'This person is permanent staff and does not need guest access'; end if;
  if v_reason is not null and (char_length(v_reason) > 300 or v_reason ~ '[[:cntrl:]]') then raise exception 'Notes can be up to 300 characters'; end if;
  perform public._guest_check_window(p_starts_at, p_expires_at, p_preset);
  select o_cats, o_assets into v_cats, v_assets from public._guest_equipment(v_dst.id, p_categories, p_asset_ids);

  select * into v_staff from public.staff where person_id = v_src.person_id and facility_id = v_dst.id;
  if v_staff.id is null then
    insert into public.staff (org_id, facility_id, display_name, person_id, category, agency_name)
      values (v_src.org_id, v_dst.id, v_src.display_name, v_src.person_id, v_src.category, v_src.agency_name) returning * into v_staff;
  elsif v_staff.category = 'permanent' then
    raise exception 'This person is permanent staff at that facility';
  elsif not v_staff.active then
    raise exception 'This person was deactivated. Reactivate them on the Staff page first';
  end if;

  perform public._guest_lock(v_staff.id);
  if exists (select 1 from public.staff_access_periods where staff_id = v_staff.id and revoked_at is null and expires_at > now()) then
    raise exception 'This person already has access. Use "Extend" to change the end time';
  end if;
  insert into public.staff_access_periods (org_id, facility_id, staff_id, starts_at, expires_at, preset, allowed_categories, allowed_asset_ids, reason, authorised_by, authorised_by_email)
    values (v_dst.org_id, v_dst.id, v_staff.id, p_starts_at, p_expires_at, p_preset, v_cats, v_assets, v_reason, (select auth.uid()), public._actor_email());
  perform public._audit(v_dst.org_id, v_dst.id, 'guest_reauthorised', v_staff.id,
    'until ' || to_char(p_expires_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'));
  return jsonb_build_object('staff_id', v_staff.id, 'starts_at', p_starts_at, 'expires_at', p_expires_at,
    'credential_state', (select credential_state from public.people where id = v_staff.person_id));
end;
$$;

-- Move the end time of current or scheduled access later (never earlier: use revoke to end it sooner).
create function public.guest_extend(p_staff uuid, p_new_expires timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_p public.staff_access_periods;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_staff from public.staff where id = p_staff;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_guests');
  if v_staff.category = 'permanent' then raise exception 'This person is permanent staff'; end if;
  if v_reason is not null and (char_length(v_reason) > 300 or v_reason ~ '[[:cntrl:]]') then raise exception 'Notes can be up to 300 characters'; end if;
  perform public._guest_lock(v_staff.id);
  select * into v_p from public.staff_access_periods where staff_id = v_staff.id and revoked_at is null and expires_at > now()
    order by expires_at desc limit 1 for update;
  if v_p.id is null then raise exception 'Access has already ended. Use "Reauthorise" to start a new period'; end if;
  if p_new_expires is null or p_new_expires <= v_p.expires_at then raise exception 'Choose a later end time'; end if;
  if extract(epoch from (p_new_expires - v_p.starts_at)) > 7776000 then raise exception 'Guest access can last at most 90 days. Make them permanent staff instead'; end if;
  update public.staff_access_periods set expires_at = p_new_expires, extended_count = extended_count + 1 where id = v_p.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'guest_extended', v_staff.id,
    to_char(v_p.expires_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' to ' || to_char(p_new_expires at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')
    || coalesce(': ' || left(v_reason, 100), ''));
  return jsonb_build_object('staff_id', v_staff.id, 'expires_at', p_new_expires);
end;
$$;

-- End access now. Anything the person still holds stays recorded as held until it is returned (by them, return-only, or by a manager).
create function public.guest_revoke(p_staff uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_n integer;
  v_held integer;
  v_asset uuid;
begin
  select * into v_staff from public.staff where id = p_staff;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_guests');
  if v_staff.category = 'permanent' then raise exception 'This person is permanent staff. Deactivate them on the Staff page instead'; end if;
  if char_length(v_reason) not between 3 and 300 or v_reason ~ '[[:cntrl:]]' then raise exception 'Give a short reason (3 to 300 characters)'; end if;
  perform public._guest_lock(v_staff.id);
  update public.staff_access_periods set revoked_at = now(), revoked_by = (select auth.uid()), revoke_reason = v_reason
    where staff_id = v_staff.id and revoked_at is null and expires_at > now();
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'This person has no current or scheduled access to revoke'; end if;
  for v_asset in select t.asset_id from public.transfers t where t.to_staff_id = v_staff.id and t.status = 'pending' loop
    perform public._end_pending_transfer(v_asset, 'cancelled', 'manager', (select auth.uid()), now());
  end loop;
  update public.people set setup_hash = null, setup_expires_at = null
    where id = v_staff.person_id and credential_state = 'setup_pending'
      and not exists (select 1 from public.staff_access_periods x join public.staff sx on sx.id = x.staff_id
                       where sx.person_id = v_staff.person_id and x.revoked_at is null and x.expires_at > now());
  select count(*) into v_held from public.custody where staff_id = v_staff.id and returned_at is null;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'guest_revoked', v_staff.id, v_held || ' items still held: ' || left(v_reason, 120));
  return jsonb_build_object('staff_id', v_staff.id, 'revoked_periods', v_n, 'still_holding', v_held);
end;
$$;

-- Change which equipment current or scheduled access covers. Items already held can still be returned.
create function public.guest_set_equipment(p_staff uuid, p_categories text[], p_asset_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_p public.staff_access_periods;
  v_cats text[];
  v_assets uuid[];
begin
  select * into v_staff from public.staff where id = p_staff;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_guests');
  if v_staff.category = 'permanent' then raise exception 'This person is permanent staff'; end if;
  select o_cats, o_assets into v_cats, v_assets from public._guest_equipment(v_staff.facility_id, p_categories, p_asset_ids);
  perform public._guest_lock(v_staff.id);
  select * into v_p from public.staff_access_periods where staff_id = v_staff.id and revoked_at is null and expires_at > now()
    order by expires_at desc limit 1 for update;
  if v_p.id is null then raise exception 'Access has ended. Use "Reauthorise" and choose the equipment there'; end if;
  update public.staff_access_periods set allowed_categories = v_cats, allowed_asset_ids = v_assets where id = v_p.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'guest_equipment_changed', v_staff.id,
    cardinality(v_cats) || ' categories, ' || cardinality(v_assets) || ' items');
  return jsonb_build_object('staff_id', v_staff.id);
end;
$$;

-- A manager-issued single-use setup code for a guest who has not set a PIN yet, or has forgotten it. Same person, same Employee ID.
create function public.guest_issue_setup_code(p_staff uuid, p_setup_hash text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_state text;
  v_until timestamptz;
begin
  select * into v_staff from public.staff where id = p_staff;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_guests');
  if v_staff.category = 'permanent' then raise exception 'Use the Staff page for permanent staff'; end if;
  if p_setup_hash is null or p_setup_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid setup code'; end if;
  perform public._guest_lock(v_staff.id);
  v_state := public._staff_access_state(v_staff.id, clock_timestamp());
  if v_state in ('expired', 'revoked') then raise exception 'Access has ended. Reauthorise this person first'; end if;
  select max(expires_at) into v_until from public.staff_access_periods where staff_id = v_staff.id and revoked_at is null;
  update public.people set pin_hash = null, credential_state = 'setup_pending', setup_hash = p_setup_hash,
         setup_expires_at = least(now() + interval '7 days', v_until)
   where id = v_staff.person_id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'setup_code_issued', v_staff.id, v_staff.display_name);
end;
$$;

-- Guest to permanent. Same person row and Employee ID, so every past collection and return stays attached. Needs manage_staff (not delegated to coordinators).
create function public.guest_convert_permanent(p_staff uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into v_staff from public.staff where id = p_staff;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  if v_staff.category = 'permanent' then raise exception 'This person is already permanent staff'; end if;
  if char_length(v_reason) not between 3 and 300 or v_reason ~ '[[:cntrl:]]' then raise exception 'Give a short reason (3 to 300 characters)'; end if;
  perform public._guest_lock(v_staff.id);
  update public.staff set category = 'permanent', agency_name = null, converted_at = now() where id = v_staff.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'guest_converted', v_staff.id, 'was ' || v_staff.category || ': ' || left(v_reason, 140));
end;
$$;

-- ------------------------------------------------------------------ manager reads (the dashboard)
create function public.list_guests(p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_fac from public.facilities where id = p_facility;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_guests');
  return coalesce((
    select jsonb_agg(x.j order by x.rank, x.sort_name) from (
      select
        case g.state when 'active' then 0 when 'scheduled' then 1 when 'expired' then 2 else 3 end as rank,
        lower(g.display_name) as sort_name,
        jsonb_build_object(
          'staff_id', g.id, 'name', g.display_name, 'category', g.category, 'agency_name', g.agency_name, 'employee_ref', g.employee_ref,
          'credential_state', g.credential_state, 'deactivated', not g.active, 'status', g.state,
          'starts_at', lp.starts_at, 'expires_at', lp.expires_at, 'preset', lp.preset, 'reason', lp.reason,
          'authorised_by_email', lp.authorised_by_email, 'revoked_at', lp.revoked_at, 'revoke_reason', lp.revoke_reason,
          'extended_count', lp.extended_count,
          'allowed_categories', coalesce(to_jsonb(lp.allowed_categories), '[]'::jsonb),
          'allowed_assets', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'short_code', a.short_code) order by a.name)
                                       from public.assets a where a.id = any (lp.allowed_asset_ids)), '[]'::jsonb),
          'periods_total', (select count(*) from public.staff_access_periods q where q.staff_id = g.id),
          'holding', coalesce((select jsonb_agg(jsonb_build_object('asset_id', a.id, 'name', a.name, 'short_code', a.short_code,
                                                                  'category', a.category, 'checked_out_at', c.checked_out_at) order by c.checked_out_at)
                                from public.custody c join public.assets a on a.id = c.asset_id
                               where c.staff_id = g.id and c.returned_at is null), '[]'::jsonb)) as j
      from (
        select s.id, s.display_name, s.category, s.agency_name, s.active, pe.employee_ref, pe.credential_state,
               public._staff_access_state(s.id, v_now) as state
          from public.staff s join public.people pe on pe.id = s.person_id
         where s.facility_id = v_fac.id and s.category <> 'permanent'
      ) g
      left join lateral (
        select p.* from public.staff_access_periods p where p.staff_id = g.id
         order by (p.revoked_at is null and p.starts_at <= v_now and v_now < p.expires_at) desc,
                  (p.revoked_at is null and p.starts_at > v_now) desc, p.expires_at desc limit 1) lp on true
      order by 1, 2 limit 300) x), '[]'::jsonb);
end;
$$;

-- Find someone who has worked here (or, for organisation-wide managers, anywhere in the organisation) before, to authorise another shift.
create function public.guest_search(p_facility uuid, p_query text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_q text := btrim(coalesce(p_query, ''));
  v_like text;
  v_now timestamptz := clock_timestamp();
  v_wide boolean;
begin
  select * into v_fac from public.facilities where id = p_facility;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_guests');
  if char_length(v_q) < 2 or char_length(v_q) > 80 then return '[]'::jsonb; end if;
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_wide := v_fac.org_id in (select public.orgs_with_permission('manage_guests'));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'staff_id', s.id, 'name', s.display_name, 'category', s.category, 'agency_name', s.agency_name, 'employee_ref', pe.employee_ref,
        'facility_id', s.facility_id, 'facility_name', f.name, 'status', public._staff_access_state(s.id, v_now),
        'last_expires_at', (select max(q.expires_at) from public.staff_access_periods q where q.staff_id = s.id), 'deactivated', not s.active)
      order by s.display_name)
    from (select s2.* from public.staff s2 join public.people pe2 on pe2.id = s2.person_id
           where s2.org_id = v_fac.org_id and s2.category <> 'permanent' and (v_wide or s2.facility_id = v_fac.id)
             and (s2.display_name ilike v_like or s2.agency_name ilike v_like or lower(pe2.employee_ref) = lower(v_q))
           order by s2.display_name limit 20) s
    join public.people pe on pe.id = s.person_id join public.facilities f on f.id = s.facility_id), '[]'::jsonb);
end;
$$;

-- One guest's authorisations, equipment activity and audit trail (names are never in the ledger; the asset name is joined at read time).
create function public.guest_history(p_staff uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_staff from public.staff where id = p_staff;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_guests');
  return jsonb_build_object(
    'staff', jsonb_build_object('id', v_staff.id, 'name', v_staff.display_name, 'category', v_staff.category, 'agency_name', v_staff.agency_name,
                                'converted_at', v_staff.converted_at, 'status', public._staff_access_state(v_staff.id, v_now)),
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'starts_at', p.starts_at, 'expires_at', p.expires_at, 'preset', p.preset, 'reason', p.reason,
        'authorised_by_email', p.authorised_by_email, 'created_at', p.created_at, 'extended_count', p.extended_count,
        'revoked_at', p.revoked_at, 'revoke_reason', p.revoke_reason, 'allowed_categories', to_jsonb(p.allowed_categories),
        'allowed_item_count', cardinality(p.allowed_asset_ids)) order by p.starts_at desc)
      from public.staff_access_periods p where p.staff_id = v_staff.id), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object(
        'at', e.created_at, 'type', e.type, 'asset_name', a.name, 'short_code', a.short_code, 'by_manager', e.actor_user_id is not null) order by e.created_at desc)
      from (select * from public.asset_events where staff_id = v_staff.id or related_staff_id = v_staff.id order by created_at desc limit 100) e
      join public.assets a on a.id = e.asset_id), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'action', l.action, 'by', l.actor_email, 'detail', l.detail) order by l.created_at desc)
      from (select * from public.audit_log where subject_id = v_staff.id order by created_at desc limit 100) l), '[]'::jsonb));
end;
$$;

-- ------------------------------------------------------------------ alerts: access ended while equipment is still out
-- Recipients: the usual manager alerts, delegated coordinators of that facility, and whoever authorised the access.
create function public._guest_alert_recipients(p_org uuid, p_facility uuid, p_authoriser uuid)
returns table (rcpt_user_id uuid, rcpt_email text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.rcpt_user_id, r.rcpt_email from public._alert_recipients(p_org, p_facility, 'overdue', false) r
  union
  select m.user_id, u.email::text from public.memberships m join auth.users u on u.id = m.user_id
   where m.org_id = p_org and u.email is not null and m.role = 'shift_coordinator'
     and exists (select 1 from public.facility_grants g where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility)
  union
  select m.user_id, u.email::text from public.memberships m join auth.users u on u.id = m.user_id
   where m.org_id = p_org and m.user_id = p_authoriser and u.email is not null;
$$;

create or replace function public.sweep_alerts(p_now timestamptz default now()) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_n integer;
  v_overdue integer := 0;
  v_escalated integer := 0;
  v_faults integer := 0;
  v_maint integer := 0;
  v_guest integer := 0;
begin
  for r in
    select c.id as custody_id, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone,
           coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) as due_at, f.grace_minutes, f.escalate_after_minutes
      from public.custody c
      join public.assets a on a.id = c.asset_id
      join public.facilities f on f.id = c.facility_id
     where c.returned_at is null and a.status = 'checked_out' and f.alerts_enabled
       and p_now > coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) + make_interval(mins => f.grace_minutes)
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'overdue_manager', 'overdue:' || r.custody_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                'due_at', r.due_at, 'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'overdue', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_overdue := v_overdue + v_n;

    if p_now > r.due_at + make_interval(mins => r.grace_minutes + r.escalate_after_minutes) then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'overdue_owner', 'overdue-escalated:' || r.custody_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                  'due_at', r.due_at, 'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'overdue', true) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_escalated := v_escalated + v_n;
    end if;
  end loop;

  for r in
    select e.id as event_id, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone, e.created_at
      from public.asset_events e
      join public.assets a on a.id = e.asset_id
      join public.facilities f on f.id = e.facility_id
     where e.type = 'fault_reported' and f.alerts_enabled and e.created_at <= p_now and e.created_at > p_now - interval '24 hours'
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'fault', 'fault:' || r.event_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone, 'reported_at', r.created_at), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'fault', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_faults := v_faults + v_n;
  end loop;

  for r in
    select mp.id as plan_id, mp.title, mp.next_due_at, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone
      from public.maintenance_plans mp
      join public.assets a on a.id = mp.asset_id
      join public.facilities f on f.id = mp.facility_id
     where mp.active and a.status <> 'retired' and f.alerts_enabled and mp.next_due_at <= p_now
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'maintenance_due', 'maintenance:' || r.plan_id || ':' || to_char(r.next_due_at at time zone 'UTC', 'YYYYMMDD"T"HH24MISS'), x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                'plan_title', r.title, 'due_at', r.next_due_at), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'maintenance', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_maint := v_maint + v_n;
  end loop;

  -- A guest whose access has ended (expired or revoked) and who still holds equipment: tell the people responsible, once per period.
  -- Nothing is returned automatically; the items stay with the guest in the record until someone returns them.
  for r in
    select s.id as staff_id, s.display_name, s.category, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone,
           lp.id as period_id, lp.expires_at, lp.revoked_at, lp.authorised_by,
           (select count(*) from public.custody c where c.staff_id = s.id and c.returned_at is null) as held
      from public.staff s
      join public.facilities f on f.id = s.facility_id
      join lateral (select p.* from public.staff_access_periods p where p.staff_id = s.id order by p.expires_at desc, p.created_at desc limit 1) lp on true
     where s.category <> 'permanent' and f.alerts_enabled
       and exists (select 1 from public.custody c where c.staff_id = s.id and c.returned_at is null)
       and public._staff_access_state(s.id, p_now) in ('expired', 'revoked')
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'guest_access_ended', 'guest-ended:' || r.staff_id || ':' || r.period_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('staff_id', r.staff_id, 'guest_name', r.display_name, 'category', r.category, 'facility_name', r.facility_name,
                                'timezone', r.timezone, 'ended_at', coalesce(r.revoked_at, r.expires_at), 'revoked', r.revoked_at is not null,
                                'items_held', r.held), p_now
        from public._guest_alert_recipients(r.org_id, r.facility_id, r.authorised_by) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_guest := v_guest + v_n;
  end loop;

  return jsonb_build_object('overdue', v_overdue, 'escalated', v_escalated, 'faults', v_faults, 'maintenance', v_maint, 'guest_access_ended', v_guest);
end;
$$;

-- ------------------------------------------------------------------ offboarding and export know about the new table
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
revoke all on function public._access_period_guard(), public._staff_period(uuid, timestamptz), public._staff_access_state(uuid, timestamptz),
  public._staff_may_handle(uuid, uuid, timestamptz), public._guest_lock(uuid), public._custody_guest_gate(),
  public._guest_check_window(timestamptz, timestamptz, text), public._guest_equipment(uuid, text[], uuid[]),
  public._guest_alert_recipients(uuid, uuid, uuid),
  public.guest_register(uuid, text, text, text, text, text, timestamptz, timestamptz, text, text[], uuid[], text),
  public.guest_reauthorise(uuid, uuid, timestamptz, timestamptz, text, text[], uuid[], text),
  public.guest_extend(uuid, timestamptz, text), public.guest_revoke(uuid, text), public.guest_set_equipment(uuid, text[], uuid[]),
  public.guest_issue_setup_code(uuid, text), public.guest_convert_permanent(uuid, text),
  public.list_guests(uuid), public.guest_search(uuid, text), public.guest_history(uuid),
  public.manager_transfer(uuid, uuid, text), public.assign_staff_to_facility(uuid, uuid),
  public.complete_pin_setup(uuid, text, text, text, text), public.sweep_alerts(timestamptz),
  public.delete_organisation(uuid, text), public.export_organisation(uuid),
  public._transfer_step(text, public.facilities, public.assets, public.staff, public.custody, text, uuid, text, text, timestamptz),
  public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text),
  public.set_member_role(uuid, uuid, text), public.facilities_with_permission(text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.guest_register(uuid, text, text, text, text, text, timestamptz, timestamptz, text, text[], uuid[], text),
  public.guest_reauthorise(uuid, uuid, timestamptz, timestamptz, text, text[], uuid[], text),
  public.guest_extend(uuid, timestamptz, text), public.guest_revoke(uuid, text), public.guest_set_equipment(uuid, text[], uuid[]),
  public.guest_issue_setup_code(uuid, text), public.guest_convert_permanent(uuid, text),
  public.list_guests(uuid), public.guest_search(uuid, text), public.guest_history(uuid),
  public.manager_transfer(uuid, uuid, text), public.assign_staff_to_facility(uuid, uuid),
  public.set_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.facilities_with_permission(text) to authenticated;   -- row-level security policies call it as the signed-in role
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text),
  public.complete_pin_setup(uuid, text, text, text, text), public.sweep_alerts(timestamptz),
  public.delete_organisation(uuid, text), public.export_organisation(uuid) to service_role;
