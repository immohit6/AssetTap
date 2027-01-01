-- Staff passkeys on personal phones (WebAuthn), backend only.
--
-- A member of staff signs in with their Employee ID and PIN once (on an item's QR label page), adds a passkey on their own phone, and on a
-- later scan signs in with the phone's fingerprint, face or screen lock instead. Employee ID and PIN stay as the fallback; shared tablets
-- and badge sign-in are untouched.
--
-- What is stored: only the PUBLIC credential (credential id and public key). The private key and the biometric never leave the phone.
-- What is checked, and where:
--   * The cryptography (challenge, origin, relying party, signature, user verification) is checked by the app server with a vetted library.
--     The database never trusts a browser: every function below is callable by the service role only (or a signed-in manager).
--   * The database enforces everything else: challenges are single use and short lived, a credential only works for an ACTIVE person who is
--     ACTIVE staff at the facility of the label that was scanned, revocation takes effect immediately, and failures are counted by the same
--     rate limiter as PIN sign-in.
--   * A passkey sign-in becomes a short-lived session scoped to ONE label (10 minutes). The session is used through
--     passkey_perform_asset_action, which runs the same perform_asset_action as a PIN sign-in, so guests' access rules, shifts, due times,
--     idempotency and the ledger behave identically. The stored PIN hash never leaves the database.
--
-- Additive and forward-only. Nothing existing is changed except the audit log's list of allowed actions (one value added).

-- ------------------------------------------------------------------ tables

create table public.staff_passkeys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  person_id uuid not null,
  user_handle text not null check (user_handle ~ '^[A-Za-z0-9_-]{22,86}$'),          -- opaque random id the phone stores; not the Employee ID
  credential_id text not null check (char_length(credential_id) between 16 and 1024 and credential_id ~ '^[A-Za-z0-9_-]+$'),    -- base64url
  public_key text not null check (char_length(public_key) between 16 and 2048 and public_key ~ '^[A-Za-z0-9_-]+$'),          -- base64url COSE public key
  sign_count bigint not null default 0 check (sign_count >= 0),
  transports text[] not null default '{}' check (cardinality(transports) <= 8),
  device_type text check (device_type in ('singleDevice', 'multiDevice')),
  backed_up boolean not null default false,
  label text not null check (char_length(label) between 1 and 40),
  created_at timestamptz not null default now(),
  created_facility_id uuid references public.facilities (id),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason in ('staff', 'manager', 'departed', 'pin_reset', 'erased', 'counter_anomaly')),
  revoked_by_user uuid,
  foreign key (person_id, org_id) references public.people (id, org_id),
  check ((revoked_at is null) = (revoked_reason is null))
);
create unique index staff_passkeys_credential_id_key on public.staff_passkeys (credential_id);
create index staff_passkeys_person_active on public.staff_passkeys (person_id) where revoked_at is null;
create index staff_passkeys_person_org on public.staff_passkeys (person_id, org_id);
create index staff_passkeys_created_facility on public.staff_passkeys (created_facility_id);

create table public.staff_passkey_challenges (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('register', 'sign_in')),
  challenge text not null check (challenge ~ '^[A-Za-z0-9_-]{32,128}$'),
  org_id uuid not null,
  facility_id uuid not null references public.facilities (id),
  asset_id uuid not null references public.assets (id),
  person_id uuid,
  staff_id uuid,
  user_handle text,
  source_key text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  finished_at timestamptz
);
create index staff_passkey_challenges_person on public.staff_passkey_challenges (person_id) where used_at is null;
create index staff_passkey_challenges_expiry on public.staff_passkey_challenges (expires_at);
create index staff_passkey_challenges_facility on public.staff_passkey_challenges (facility_id);
create index staff_passkey_challenges_asset on public.staff_passkey_challenges (asset_id);

create table public.staff_passkey_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  passkey_id uuid not null references public.staff_passkeys (id),
  person_id uuid not null,
  org_id uuid not null,
  staff_id uuid not null references public.staff (id),
  facility_id uuid not null references public.facilities (id),
  asset_id uuid not null references public.assets (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create unique index staff_passkey_sessions_token on public.staff_passkey_sessions (token_hash);
create index staff_passkey_sessions_expiry on public.staff_passkey_sessions (expires_at);
create index staff_passkey_sessions_person on public.staff_passkey_sessions (person_id);
create index staff_passkey_sessions_passkey on public.staff_passkey_sessions (passkey_id);
create index staff_passkey_sessions_staff on public.staff_passkey_sessions (staff_id);
create index staff_passkey_sessions_facility on public.staff_passkey_sessions (facility_id);
create index staff_passkey_sessions_asset on public.staff_passkey_sessions (asset_id);

-- Append-only history of what happened to passkeys. Holds ids only: no names, no keys.
create table public.staff_passkey_events (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  facility_id uuid,
  person_id uuid,
  passkey_id uuid,
  type text not null check (type in ('registered', 'signed_in', 'sign_in_failed', 'revoked_by_staff', 'revoked_by_manager', 'revoked_departed',
                                     'revoked_pin_reset', 'revoked_erased', 'revoked_counter_anomaly')),
  actor_user_id uuid,
  detail text check (detail is null or char_length(detail) <= 200),
  created_at timestamptz not null default now()
);
create index staff_passkey_events_person on public.staff_passkey_events (person_id, created_at);

create function public.staff_passkey_events_immutable() returns trigger
language plpgsql set search_path = pg_temp as $$
begin
  raise exception 'staff_passkey_events is append-only' using errcode = '42501';
end;
$$;
create trigger staff_passkey_events_no_update_delete before update or delete on public.staff_passkey_events
  for each row execute function public.staff_passkey_events_immutable();
create trigger staff_passkey_events_no_truncate before truncate on public.staff_passkey_events
  for each statement execute function public.staff_passkey_events_immutable();

alter table public.staff_passkeys enable row level security;           -- no policies: only definer functions
alter table public.staff_passkey_challenges enable row level security;
alter table public.staff_passkey_sessions enable row level security;
alter table public.staff_passkey_events enable row level security;
revoke all on public.staff_passkeys, public.staff_passkey_challenges, public.staff_passkey_sessions, public.staff_passkey_events
  from public, anon, authenticated, service_role;
revoke all on function public.staff_passkey_events_immutable() from public, anon, authenticated, service_role;

-- One more administrative action in the audit log.
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated', 'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked',
  'pin_lockout_cleared', 'staff_bulk_imported', 'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked',
  'staff_anonymised', 'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed', 'maintenance_plan_created',
  'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned', 'auto_missing_changed', 'note_redacted', 'asset_moved',
  'facility_archived', 'job_created', 'job_assigned', 'job_cancelled', 'client_created', 'badge_registered', 'badge_removed',
  'badge_signin_changed', 'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted',
  'guest_equipment_changed', 'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed',
  'dock_created', 'allocation_changed', 'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed',
  'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved', 'dock_controller_registered', 'dock_controller_revoked',
  'telemetry_settings_changed', 'emergency_custody', 'due_extended', 'handover_settings_changed', 'handover_confirmed', 'handover_escalated',
  'plan_change_requested', 'plan_changed', 'assets_plan_selection', 'asset_plan_return', 'staff_designations_imported', 'asset_hold_placed',
  'asset_hold_released', 'staff_passkeys_revoked'));

-- ------------------------------------------------------------------ helpers (not callable by any app role)

-- Revokes one passkey or all of a person's passkeys, and records it. Returns how many were revoked.
create function public._passkey_revoke(p_person uuid, p_passkey uuid, p_reason text, p_actor uuid, p_facility uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    with u as (
      update public.staff_passkeys k set revoked_at = now(), revoked_reason = p_reason, revoked_by_user = p_actor
       where k.person_id = p_person and k.revoked_at is null and (p_passkey is null or k.id = p_passkey)
       returning k.id, k.org_id)
    select u.id, u.org_id from u
  loop
    n := n + 1;
    insert into public.staff_passkey_events (org_id, facility_id, person_id, passkey_id, type, actor_user_id)
      values (r.org_id, p_facility, p_person, r.id,
              case p_reason when 'staff' then 'revoked_by_staff' when 'manager' then 'revoked_by_manager' when 'departed' then 'revoked_departed'
                            when 'pin_reset' then 'revoked_pin_reset' when 'erased' then 'revoked_erased' else 'revoked_counter_anomaly' end,
              p_actor);
  end loop;
  -- Anything signed in with them stops working at once.
  update public.staff_passkey_sessions s set revoked_at = now()
   where s.person_id = p_person and s.revoked_at is null and (p_passkey is null or s.passkey_id = p_passkey);
  return n;
end;
$$;

-- Who is signing in, proved either by Employee ID + PIN (through the same sign-in door and rate limiter as every staff action,
-- via a lookup on the scanned label) or by an unexpired passkey session for that same label.
create function public._passkey_actor(p_qr_token text, p_employee_ref text, p_pin_hash text, p_session_hash text, p_source text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_asset public.assets;
  v_person public.people;
  v_staff public.staff;
  v_sess public.staff_passkey_sessions;
  v_gate jsonb;
  v_now timestamptz := now();
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
begin
  if p_qr_token is null or p_qr_token = '' then return public._fail('bad_request', 'Invalid request.'); end if;
  select * into v_asset from public.assets where qr_token = p_qr_token;
  if v_asset.id is null then return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.'); end if;

  if p_session_hash is not null then
    select s.* into v_sess from public.staff_passkey_sessions s join public.staff_passkeys k on k.id = s.passkey_id
     where s.token_hash = p_session_hash and s.revoked_at is null and s.expires_at > v_now and k.revoked_at is null and s.asset_id = v_asset.id;
    if v_sess.id is null then return public._fail('session_expired', 'Your passkey sign-in has ended. Please sign in again.'); end if;
    select * into v_person from public.people where id = v_sess.person_id;
    select * into v_staff from public.staff where id = v_sess.staff_id and active and facility_id = v_asset.facility_id;
    if v_person.id is null or v_person.credential_state <> 'active' or v_staff.id is null then
      return public._fail('session_expired', 'Your passkey sign-in has ended. Please sign in again.');
    end if;
  else
    v_gate := public.perform_asset_action(p_action => 'lookup', p_employee_ref => p_employee_ref, p_pin_hash => p_pin_hash,
      p_idempotency_key => 'lookup-no-key', p_source_key => p_source, p_qr_token => p_qr_token);
    if not coalesce((v_gate->>'ok')::boolean, false) then return v_gate; end if;
    select p.* into v_person from public.people p where p.org_id = v_asset.org_id and lower(p.employee_ref) = v_emp;
    select * into v_staff from public.staff where person_id = v_person.id and facility_id = v_asset.facility_id and active;
    if v_person.id is null or v_staff.id is null then return public._fail('invalid_pin', 'That ID or PIN didn''t work. Check both and try again.'); end if;
  end if;

  return jsonb_build_object('ok', true, 'person_id', v_person.id, 'staff_id', v_staff.id, 'org_id', v_asset.org_id,
    'facility_id', v_asset.facility_id, 'asset_id', v_asset.id, 'employee_ref', v_person.employee_ref, 'display_name', v_staff.display_name,
    'return_only', coalesce((v_gate->>'return_only')::boolean, false));
end;
$$;

-- Removes spent and expired rows now and then (never on the hot path for most calls).
create function public._passkey_purge() returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if random() < 0.05 then
    delete from public.staff_passkey_challenges where id in (
      select id from public.staff_passkey_challenges where expires_at < now() - interval '1 day' order by expires_at limit 200 for update skip locked);
    delete from public.staff_passkey_sessions where id in (
      select id from public.staff_passkey_sessions where expires_at < now() - interval '1 day' order by expires_at limit 200 for update skip locked);
  end if;
end;
$$;

create function public._passkey_source(p_source_key text) returns text
language sql immutable set search_path = pg_temp
as $$ select 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128); $$;

-- ------------------------------------------------------------------ registration (staff, service role)

-- Step 1. The person proves who they are with Employee ID + PIN (never with a passkey session, so someone holding an unlocked phone cannot
-- add their own authenticator); we remember a one-time challenge.
-- p_challenge and p_user_handle are random values made by the app server; the handle is only used for a person's first passkey.
create function public.passkey_register_begin(p_qr_token text, p_employee_ref text, p_pin_hash text, p_source_key text,
                                              p_challenge text, p_user_handle text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  a jsonb;
  v_person uuid;
  v_handle text;
  v_id uuid;
  v_expires timestamptz := now() + interval '2 minutes';
begin
  if p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{32,128}$' or p_user_handle is null or p_user_handle !~ '^[A-Za-z0-9_-]{22,86}$' then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  a := public._passkey_actor(p_qr_token, p_employee_ref, p_pin_hash, null, p_source_key);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  if (a->>'return_only')::boolean then
    return public._fail('access_ended', 'Your access has ended, so a passkey can''t be added.');
  end if;
  v_person := (a->>'person_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('assettap:passkey:' || v_person::text, 0));
  if (select count(*) from public.staff_passkeys where person_id = v_person and revoked_at is null) >= 5 then
    return public._fail('too_many_passkeys', 'You already have 5 passkeys. Remove one first.');
  end if;
  select k.user_handle into v_handle from public.staff_passkeys k where k.person_id = v_person order by k.created_at limit 1;
  v_handle := coalesce(v_handle, p_user_handle);
  perform public._passkey_purge();
  delete from public.staff_passkey_challenges where person_id = v_person and purpose = 'register' and used_at is null;
  insert into public.staff_passkey_challenges (purpose, challenge, org_id, facility_id, asset_id, person_id, staff_id, user_handle, source_key, expires_at)
    values ('register', p_challenge, (a->>'org_id')::uuid, (a->>'facility_id')::uuid, (a->>'asset_id')::uuid, v_person, (a->>'staff_id')::uuid,
            v_handle, public._passkey_source(p_source_key), v_expires)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'challenge_id', v_id, 'expires_at', v_expires, 'user_handle', v_handle,
    'user_name', a->>'employee_ref', 'display_name', a->>'display_name',
    'exclude', coalesce((select jsonb_agg(k.credential_id order by k.created_at) from public.staff_passkeys k
                          where k.person_id = v_person and k.revoked_at is null), '[]'::jsonb));
end;
$$;

-- Burns a challenge (single use) and returns what the server needs to verify the browser's answer. Called BEFORE verifying, so a failed
-- attempt cannot be retried with the same challenge.
create function public.passkey_challenge_take(p_challenge_id uuid, p_purpose text, p_qr_token text, p_source_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.staff_passkey_challenges;
  v_asset public.assets;
begin
  if p_purpose not in ('register', 'sign_in') or p_challenge_id is null or p_qr_token is null then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  select * into v_asset from public.assets where qr_token = p_qr_token;
  update public.staff_passkey_challenges x set used_at = now()
   where x.id = p_challenge_id and x.purpose = p_purpose and x.used_at is null and x.expires_at > now() and x.asset_id = v_asset.id
   returning * into c;
  if c.id is null then
    if p_purpose = 'sign_in' and v_asset.id is not null then
      insert into public.pin_attempts (facility_id, source_key, success, subject)
        values (v_asset.facility_id, public._passkey_source(p_source_key), false, 'pk:' || md5(public._passkey_source(p_source_key)));
    end if;
    return public._fail('challenge_invalid', 'That took too long or was already used. Please try again.');
  end if;
  return jsonb_build_object('ok', true, 'challenge', c.challenge, 'person_id', c.person_id, 'staff_id', c.staff_id, 'facility_id', c.facility_id,
    'user_handle', c.user_handle);
end;
$$;

-- Step 2, after the server verified the phone's answer: store the PUBLIC credential for the person the challenge was issued to.
create function public.passkey_register_finish(p_challenge_id uuid, p_credential_id text, p_public_key text, p_sign_count bigint, p_transports text[],
                                               p_device_type text, p_backed_up boolean, p_label text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.staff_passkey_challenges;
  v_label text := nullif(btrim(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]+', ' ', 'g')), '');
  v_row public.staff_passkeys;
  v_person public.people;
begin
  select * into c from public.staff_passkey_challenges where id = p_challenge_id for update;
  if c.id is null or c.purpose <> 'register' or c.used_at is null or c.finished_at is not null or c.created_at < now() - interval '5 minutes' then
    return public._fail('challenge_invalid', 'That took too long or was already used. Please try again.');
  end if;
  select * into v_person from public.people where id = c.person_id;
  if v_person.id is null or v_person.credential_state <> 'active'
     or not exists (select 1 from public.staff s where s.id = c.staff_id and s.active) then
    return public._fail('not_allowed', 'This account can''t add a passkey right now. Ask a manager.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('assettap:passkey:' || c.person_id::text, 0));
  if (select count(*) from public.staff_passkeys where person_id = c.person_id and revoked_at is null) >= 5 then
    return public._fail('too_many_passkeys', 'You already have 5 passkeys. Remove one first.');
  end if;
  if p_credential_id is null or char_length(p_credential_id) not between 16 and 1024 or p_credential_id !~ '^[A-Za-z0-9_-]+$'
     or p_public_key is null or char_length(p_public_key) not between 16 and 2048 or p_public_key !~ '^[A-Za-z0-9_-]+$'
     or p_sign_count is null or p_sign_count < 0 or p_device_type not in ('singleDevice', 'multiDevice') then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  begin
    insert into public.staff_passkeys (org_id, person_id, user_handle, credential_id, public_key, sign_count, transports, device_type, backed_up,
                                       label, created_facility_id)
      values (c.org_id, c.person_id, c.user_handle, p_credential_id, p_public_key, p_sign_count, coalesce(p_transports, '{}'), p_device_type,
              coalesce(p_backed_up, false), left(coalesce(v_label, 'My phone'), 40), c.facility_id)
      returning * into v_row;
  exception when unique_violation then
    return public._fail('passkey_exists', 'That passkey is already registered.');
  end;
  update public.staff_passkey_challenges set finished_at = now() where id = c.id;
  insert into public.staff_passkey_events (org_id, facility_id, person_id, passkey_id, type) values (c.org_id, c.facility_id, c.person_id, v_row.id, 'registered');
  return jsonb_build_object('ok', true, 'passkey', jsonb_build_object('id', v_row.id, 'label', v_row.label, 'created_at', v_row.created_at,
    'device_type', v_row.device_type, 'backed_up', v_row.backed_up));
end;
$$;

-- ------------------------------------------------------------------ sign in (staff, service role)

-- Step 1: the person scanned a label. We hold a one-time challenge for that label. Attempts share the PIN sign-in rate limiter.
create function public.passkey_signin_begin(p_qr_token text, p_source_key text, p_challenge text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_asset public.assets;
  v_fac public.facilities;
  v_blocked jsonb;
  v_id uuid;
  v_source text := public._passkey_source(p_source_key);
  v_expires timestamptz := now() + interval '2 minutes';
begin
  if p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{32,128}$' or p_qr_token is null then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  select * into v_asset from public.assets where qr_token = p_qr_token;
  if v_asset.id is null then return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.'); end if;
  select * into v_fac from public.facilities where id = v_asset.facility_id;
  v_blocked := public._signin_blocked(v_fac.id, v_source, 'pk:' || md5(v_source), clock_timestamp());
  if v_blocked is not null then return v_blocked; end if;
  perform public._passkey_purge();
  insert into public.staff_passkey_challenges (purpose, challenge, org_id, facility_id, asset_id, source_key, expires_at)
    values ('sign_in', p_challenge, v_fac.org_id, v_fac.id, v_asset.id, v_source, v_expires) returning id into v_id;
  return jsonb_build_object('ok', true, 'challenge_id', v_id, 'expires_at', v_expires, 'facility_name', v_fac.name);
end;
$$;

-- Step 2: the phone named a credential. Returns the public key and counter the server needs to verify the answer. The same
-- generic failure is returned whether the credential is unknown, revoked, belongs to someone who has left, or to a person who
-- is not staff at this facility, so the answer cannot be used to probe.
create function public.passkey_signin_credential(p_challenge_id uuid, p_qr_token text, p_credential_id text, p_source_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t jsonb;
  k public.staff_passkeys;
  v_asset public.assets;
  v_fail jsonb := public._fail('passkey_failed', 'That passkey didn''t work. Use your Employee ID and PIN instead.');
  v_source text := public._passkey_source(p_source_key);
begin
  t := public.passkey_challenge_take(p_challenge_id, 'sign_in', p_qr_token, p_source_key);
  if not coalesce((t->>'ok')::boolean, false) then return t; end if;
  select * into v_asset from public.assets where qr_token = p_qr_token;
  if p_credential_id is null or char_length(p_credential_id) not between 16 and 1024 or p_credential_id !~ '^[A-Za-z0-9_-]+$' then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_asset.facility_id, v_source, false, 'pk:' || md5(v_source));
    return v_fail;
  end if;
  select * into k from public.staff_passkeys where credential_id = p_credential_id and revoked_at is null;
  if k.id is null
     or not exists (select 1 from public.people p where p.id = k.person_id and p.credential_state = 'active')
     or not exists (select 1 from public.staff s where s.person_id = k.person_id and s.facility_id = v_asset.facility_id and s.active) then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_asset.facility_id, v_source, false, 'pk:' || md5(v_source));
    return v_fail;
  end if;
  return jsonb_build_object('ok', true, 'passkey_id', k.id, 'challenge', t->>'challenge', 'public_key', k.public_key, 'sign_count', k.sign_count,
    'transports', to_jsonb(k.transports), 'user_handle', k.user_handle);
end;
$$;

-- The server could not verify the phone's answer (bad signature, wrong origin, user not verified, counter went backwards...). Counted like a wrong PIN.
create function public.passkey_signin_failed(p_challenge_id uuid, p_passkey_id uuid, p_source_key text, p_counter_anomaly boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.staff_passkey_challenges;
  k public.staff_passkeys;
  v_source text := public._passkey_source(p_source_key);
begin
  select * into c from public.staff_passkey_challenges where id = p_challenge_id and purpose = 'sign_in';
  if c.id is null then return public._fail('challenge_invalid', 'That took too long or was already used. Please try again.'); end if;
  insert into public.pin_attempts (facility_id, source_key, success, subject) values (c.facility_id, v_source, false, 'pk:' || md5(v_source));
  select * into k from public.staff_passkeys where id = p_passkey_id and revoked_at is null;
  if k.id is not null then
    if p_counter_anomaly then
      -- A counter that goes backwards means the credential may have been copied. Stop trusting it.
      perform public._passkey_revoke(k.person_id, k.id, 'counter_anomaly', null, c.facility_id);
    else
      insert into public.staff_passkey_events (org_id, facility_id, person_id, passkey_id, type) values (k.org_id, c.facility_id, k.person_id, k.id, 'sign_in_failed');
    end if;
  end if;
  return public._fail('passkey_failed', 'That passkey didn''t work. Use your Employee ID and PIN instead.');
end;
$$;

-- Step 3, after the server verified the answer: open a short session for THIS label only.
create function public.passkey_signin_finish(p_challenge_id uuid, p_passkey_id uuid, p_new_sign_count bigint, p_user_verified boolean,
                                             p_session_hash text, p_source_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c public.staff_passkey_challenges;
  k public.staff_passkeys;
  v_staff public.staff;
  v_fac public.facilities;
  v_expires timestamptz := now() + interval '10 minutes';
  v_fail jsonb := public._fail('passkey_failed', 'That passkey didn''t work. Use your Employee ID and PIN instead.');
begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' or p_new_sign_count is null or p_new_sign_count < 0 then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  select * into c from public.staff_passkey_challenges where id = p_challenge_id for update;
  if c.id is null or c.purpose <> 'sign_in' or c.used_at is null or c.finished_at is not null or c.created_at < now() - interval '5 minutes' then
    return public._fail('challenge_invalid', 'That took too long or was already used. Please try again.');
  end if;
  select * into k from public.staff_passkeys where id = p_passkey_id for update;
  if k.id is null or k.revoked_at is not null or not coalesce(p_user_verified, false) then
    return public.passkey_signin_failed(p_challenge_id, p_passkey_id, p_source_key);
  end if;
  -- Staff at THIS label's facility, active, with a working PIN credential (a PIN reset or a leaver ends passkeys too).
  select s.* into v_staff from public.staff s where s.person_id = k.person_id and s.facility_id = c.facility_id and s.active;
  if v_staff.id is null or not exists (select 1 from public.people p where p.id = k.person_id and p.credential_state = 'active') then
    return public.passkey_signin_failed(p_challenge_id, p_passkey_id, p_source_key);
  end if;
  -- The counter must move forward when the phone keeps one (many phones always report 0).
  if (p_new_sign_count > 0 or k.sign_count > 0) and p_new_sign_count <= k.sign_count then
    return public.passkey_signin_failed(p_challenge_id, p_passkey_id, p_source_key, true);
  end if;
  update public.staff_passkeys set sign_count = p_new_sign_count, last_used_at = now() where id = k.id;
  update public.staff_passkey_challenges set finished_at = now() where id = c.id;
  insert into public.staff_passkey_sessions (token_hash, passkey_id, person_id, org_id, staff_id, facility_id, asset_id, expires_at)
    values (p_session_hash, k.id, k.person_id, k.org_id, v_staff.id, c.facility_id, c.asset_id, v_expires);
  insert into public.staff_passkey_events (org_id, facility_id, person_id, passkey_id, type) values (k.org_id, c.facility_id, k.person_id, k.id, 'signed_in');
  select * into v_fac from public.facilities where id = c.facility_id;
  return jsonb_build_object('ok', true, 'expires_at', v_expires, 'staff_name', v_staff.display_name, 'facility_name', v_fac.name, 'timezone', v_fac.timezone);
end;
$$;

-- Uses a passkey session for a label: the very same staff action a PIN sign-in would run. The stored PIN hash stays in the database.
create function public.passkey_perform_asset_action(p_session_hash text, p_qr_token text, p_action text, p_idempotency_key text, p_source_key text,
                                                    p_note text default null, p_to_ref text default null, p_shift_choice text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  a jsonb;
  v_person public.people;
begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' then return public._fail('bad_request', 'Invalid request.'); end if;
  a := public._passkey_actor(p_qr_token, null, null, p_session_hash, p_source_key);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  select * into v_person from public.people where id = (a->>'person_id')::uuid;
  return public.perform_asset_action(p_action => p_action, p_employee_ref => v_person.employee_ref, p_pin_hash => v_person.pin_hash,
    p_idempotency_key => p_idempotency_key, p_source_key => p_source_key, p_qr_token => p_qr_token, p_note => p_note, p_to_ref => p_to_ref,
    p_shift_choice => p_shift_choice);
end;
$$;

-- ------------------------------------------------------------------ a person's own passkeys (staff, service role)

create function public.passkey_list_own(p_qr_token text, p_employee_ref text, p_pin_hash text, p_session_hash text, p_source_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a jsonb;
begin
  a := public._passkey_actor(p_qr_token, p_employee_ref, p_pin_hash, p_session_hash, p_source_key);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  return jsonb_build_object('ok', true, 'passkeys', coalesce((
    select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'created_at', k.created_at, 'last_used_at', k.last_used_at,
                                        'device_type', k.device_type, 'backed_up', k.backed_up) order by k.created_at)
      from public.staff_passkeys k where k.person_id = (a->>'person_id')::uuid and k.revoked_at is null), '[]'::jsonb));
end;
$$;

-- Removes one of the person's own passkeys (or all of them when p_passkey_id is null): for example a lost or replaced phone.
create function public.passkey_revoke_own(p_qr_token text, p_employee_ref text, p_pin_hash text, p_session_hash text, p_source_key text,
                                          p_passkey_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a jsonb;
  n integer;
begin
  a := public._passkey_actor(p_qr_token, p_employee_ref, p_pin_hash, p_session_hash, p_source_key);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  n := public._passkey_revoke((a->>'person_id')::uuid, p_passkey_id, 'staff', null, (a->>'facility_id')::uuid);
  if n = 0 and p_passkey_id is not null then return public._fail('not_found', 'That passkey was not found.'); end if;
  return jsonb_build_object('ok', true, 'revoked', n);
end;
$$;

-- ------------------------------------------------------------------ managers (signed in, with permission)

-- Every active member of staff at the facility and how many working passkeys they have.
create function public.list_staff_passkeys(p_facility_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_staff');
  return coalesce((
    select jsonb_agg(jsonb_build_object('staff_id', s.id, 'display_name', s.display_name, 'employee_ref', p.employee_ref,
             'active_passkeys', (select count(*) from public.staff_passkeys k where k.person_id = p.id and k.revoked_at is null),
             'last_used_at', (select max(k.last_used_at) from public.staff_passkeys k where k.person_id = p.id and k.revoked_at is null))
           order by s.display_name)
      from public.staff s join public.people p on p.id = s.person_id
     where s.facility_id = v_fac.id and s.active), '[]'::jsonb);
end;
$$;

-- One person's passkeys (labels and dates only).
create function public.staff_passkey_details(p_staff_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  if v_staff.id is null then raise exception 'Staff member not found'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'created_at', k.created_at, 'last_used_at', k.last_used_at,
             'device_type', k.device_type, 'backed_up', k.backed_up, 'revoked_at', k.revoked_at, 'revoked_reason', k.revoked_reason)
           order by k.created_at desc)
      from public.staff_passkeys k where k.person_id = v_staff.person_id), '[]'::jsonb);
end;
$$;

-- Lost phone or someone who has left: switch passkeys off at once. One passkey, or all of the person's passkeys when p_passkey_id is null.
-- A passkey belongs to the person, not one facility, so this applies wherever they work. PIN sign-in is not affected.
create function public.revoke_staff_passkeys(p_staff_id uuid, p_passkey_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  n integer;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  if v_staff.id is null then raise exception 'Staff member not found'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  n := public._passkey_revoke(v_staff.person_id, p_passkey_id, 'manager', (select auth.uid()), v_staff.facility_id);
  if n > 0 then
    perform public._audit(v_staff.org_id, v_staff.facility_id, 'staff_passkeys_revoked', v_staff.id, v_staff.display_name || ': ' || n || ' passkey' || case when n = 1 then '' else 's' end);
  end if;
  return jsonb_build_object('ok', true, 'revoked', n);
end;
$$;

-- ------------------------------------------------------------------ automatic revocation

-- Someone who is no longer active staff anywhere cannot keep a working passkey.
create function public._passkeys_staff_left() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if old.active and not new.active and new.person_id is not null
     and not exists (select 1 from public.staff s where s.person_id = new.person_id and s.active) then
    perform public._passkey_revoke(new.person_id, null, 'departed', null, new.facility_id);
  end if;
  return null;
end;
$$;
create trigger staff_passkeys_on_leave after update of active on public.staff
  for each row execute function public._passkeys_staff_left();

-- A PIN reset, a changed PIN, a changed or removed Employee ID (erasing a person) all end the person's passkeys.
create function public._passkeys_credential_changed() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public._passkey_revoke(new.id, null, case when new.employee_ref is null and old.employee_ref is not null then 'erased' else 'pin_reset' end, null, null);
  return null;
end;
$$;
create trigger staff_passkeys_on_credential_change after update of credential_state, pin_hash, employee_ref on public.people
  for each row when (old.credential_state = 'active' and (new.credential_state is distinct from old.credential_state
                     or new.pin_hash is distinct from old.pin_hash or new.employee_ref is distinct from old.employee_ref))
  execute function public._passkeys_credential_changed();

-- ------------------------------------------------------------------ grants

revoke all on function
  public._passkey_revoke(uuid, uuid, text, uuid, uuid), public._passkey_actor(text, text, text, text, text), public._passkey_purge(),
  public._passkey_source(text), public._passkeys_staff_left(), public._passkeys_credential_changed()
  from public, anon, authenticated, service_role;

revoke all on function
  public.passkey_register_begin(text, text, text, text, text, text), public.passkey_challenge_take(uuid, text, text, text),
  public.passkey_register_finish(uuid, text, text, bigint, text[], text, boolean, text), public.passkey_signin_begin(text, text, text),
  public.passkey_signin_credential(uuid, text, text, text), public.passkey_signin_failed(uuid, uuid, text, boolean),
  public.passkey_signin_finish(uuid, uuid, bigint, boolean, text, text),
  public.passkey_perform_asset_action(text, text, text, text, text, text, text, text),
  public.passkey_list_own(text, text, text, text, text), public.passkey_revoke_own(text, text, text, text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.passkey_register_begin(text, text, text, text, text, text), public.passkey_challenge_take(uuid, text, text, text),
  public.passkey_register_finish(uuid, text, text, bigint, text[], text, boolean, text), public.passkey_signin_begin(text, text, text),
  public.passkey_signin_credential(uuid, text, text, text), public.passkey_signin_failed(uuid, uuid, text, boolean),
  public.passkey_signin_finish(uuid, uuid, bigint, boolean, text, text),
  public.passkey_perform_asset_action(text, text, text, text, text, text, text, text),
  public.passkey_list_own(text, text, text, text, text), public.passkey_revoke_own(text, text, text, text, text, uuid)
  to service_role;

revoke all on function public.list_staff_passkeys(uuid), public.staff_passkey_details(uuid), public.revoke_staff_passkeys(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_staff_passkeys(uuid), public.staff_passkey_details(uuid), public.revoke_staff_passkeys(uuid, uuid) to authenticated;
