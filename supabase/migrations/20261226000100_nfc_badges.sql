-- Badge sign-in (NFC card or fob) for staff, additive.
-- A badge only says WHO is signing in, exactly like the Employee ID. The 6-digit PIN is still required for every collect, return
-- and fault report, and the existing wrong-PIN counters, 15-minute blocks and audit all apply unchanged. A cloned badge alone
-- therefore gets nobody anything.
-- The badge number is never stored: only HMAC-SHA256(pepper, 'badge:v1:' || org_id || ':' || badge) computed on the server.
-- Owners and administrators switch badge sign-in on or off per facility (off by default).

alter table public.people add column badge_hash text check (badge_hash is null or badge_hash ~ '^[0-9a-f]{64}$');
alter table public.people add column badge_set_at timestamptz;
create unique index people_badge_unique on public.people (org_id, badge_hash) where badge_hash is not null;
grant select (badge_set_at) on public.people to authenticated;   -- "has a badge" is visible; the hash never is

alter table public.facilities add column badge_signin boolean not null default false;

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived',
  'job_created', 'job_assigned', 'job_cancelled', 'client_created',
  'badge_registered', 'badge_removed', 'badge_signin_changed'));

-- ------------------------------------------------------- owner's switch

create function public.set_badge_signin(p_facility_id uuid, p_enabled boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_fac.org_id, null, 'manage_facilities');
  if p_enabled is null then raise exception 'Choose on or off'; end if;
  update public.facilities set badge_signin = p_enabled where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'badge_signin_changed', v_fac.id, case when p_enabled then 'on' else 'off' end);
end;
$$;

-- ---------------------------------------------------- manager: badges

-- Gives (or replaces) a person's badge. p_badge_hash is computed by the server from the number on the badge.
create function public.register_staff_badge(p_staff_id uuid, p_badge_hash text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_person public.people;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  if p_badge_hash is null or p_badge_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid badge'; end if;
  if not v_staff.active then raise exception 'Switch this person back on before giving them a badge'; end if;
  select * into v_person from public.people where id = v_staff.person_id for update;
  begin
    update public.people set badge_hash = p_badge_hash, badge_set_at = now() where id = v_person.id;
  exception when unique_violation then
    raise exception 'That badge is already registered to someone else';
  end;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'badge_registered', v_staff.id, v_staff.display_name);
end;
$$;

-- Switches a badge off at once (lost or stolen card).
create function public.remove_staff_badge(p_staff_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_person public.people;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  if v_staff.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  select * into v_person from public.people where id = v_staff.person_id for update;
  if v_person.badge_hash is null then raise exception 'This person has no badge'; end if;
  update public.people set badge_hash = null, badge_set_at = null where id = v_person.id;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'badge_removed', v_staff.id, v_staff.display_name);
end;
$$;

-- Removing a person's details removes their badge too (same body as before, plus the badge columns).
create or replace function public.anonymise_staff(p_staff_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff;
  v_ids uuid[];
  v_emp text;
begin
  select * into v_staff from public.staff where id = p_staff_id;
  perform public._require_permission(v_staff.org_id, v_staff.facility_id, 'manage_staff');
  select array_agg(id) into v_ids from public.staff where person_id = v_staff.person_id;
  if exists (select 1 from public.staff where person_id = v_staff.person_id and active) then
    raise exception 'Deactivate this person before removing their details';
  end if;
  select lower(employee_ref) into v_emp from public.people where id = v_staff.person_id;

  perform set_config('assettap.ledger_redact', 'on', true);
  update public.asset_events set response = response - 'staff_name' where staff_id = any (v_ids) and response ? 'staff_name';
  update public.audit_log set detail = 'Redacted for privacy' where subject_id = any (v_ids) and detail is not null and detail <> 'Redacted for privacy';
  perform set_config('assettap.ledger_redact', 'off', true);

  update public.staff set display_name = 'Former staff member' where id = any (v_ids);
  update public.people set employee_ref = null, credential_state = 'legacy', pin_hash = null, setup_hash = null, setup_expires_at = null,
                           badge_hash = null, badge_set_at = null
    where id = v_staff.person_id;
  if v_emp is not null then delete from public.pin_attempts where subject = v_emp and facility_id in (select facility_id from public.staff where person_id = v_staff.person_id); end if;
  perform public._audit(v_staff.org_id, v_staff.facility_id, 'staff_anonymised', v_staff.id, 'Name and Employee ID removed');
end;
$$;

-- ------------------------------------------- staff-facing (server only)

-- Turns a tapped badge into the Employee ID it belongs to, so the normal PIN check can follow. Works only where a manager has
-- switched badge sign-in on, only for an active person with a working PIN at this facility. Every failure looks the same
-- (unknown badge, badge sign-in off, person not set up, person deactivated) and counts towards the per-place limit, so
-- guessing badge numbers from one tablet or one place gets blocked just like guessing PINs.
create function public.resolve_badge(p_facility_id uuid, p_badge_hash text, p_source_key text, p_kiosk_id uuid default null) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_person public.people;
  v_source text;
  v_now timestamptz;
  v_blocked jsonb;
  v_subject text := 'badge:' || gen_random_uuid()::text;   -- unique, so only the per-place counter applies to unknown badges
begin
  if p_badge_hash is null or p_badge_hash !~ '^[0-9a-f]{64}$' then return public._fail('bad_request', 'Invalid request.'); end if;
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then return public._fail('bad_request', 'Invalid request.'); end if;
  if p_kiosk_id is not null then
    if not exists (select 1 from public.kiosks k where k.id = p_kiosk_id and k.facility_id = v_fac.id and k.revoked_at is null and k.token_hash is not null) then
      return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
    end if;
    v_source := 'kiosk:' || p_kiosk_id::text;
  else
    v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  v_now := clock_timestamp();
  v_blocked := public._signin_blocked(v_fac.id, v_source, v_subject, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and p.badge_hash = p_badge_hash and p.credential_state = 'active' and p.employee_ref is not null;
  if v_fac.badge_signin is not true or v_person.id is null then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, false, v_subject);
    return public._fail('invalid_pin', 'That badge or PIN didn''t work. Try again, or sign in with your Employee ID.');
  end if;
  return jsonb_build_object('ok', true, 'employee_ref', lower(v_person.employee_ref));
end;
$$;

-- Labels and tablets tell the sign-in screen whether to offer "tap your badge".
create or replace function public.public_asset_info(p_qr_token text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_a public.assets;
  v_f public.facilities;
begin
  select * into v_a from public.assets where qr_token = p_qr_token;
  if v_a.id is null or v_a.status = 'retired' then
    return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
  end if;
  select * into v_f from public.facilities where id = v_a.facility_id;
  return jsonb_build_object('ok', true, 'asset_name', v_a.name, 'facility_id', v_f.id, 'org_id', v_f.org_id,
                            'facility_name', v_f.name, 'timezone', v_f.timezone, 'badge_signin', v_f.badge_signin);
end;
$$;

create or replace function public.kiosk_by_device(p_device_hash text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_k public.kiosks;
  v_f public.facilities;
begin
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
  end if;
  select * into v_k from public.kiosks where token_hash = p_device_hash and revoked_at is null;
  if v_k.id is null then
    return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
  end if;
  select * into v_f from public.facilities where id = v_k.facility_id;
  return jsonb_build_object('ok', true, 'kiosk_id', v_k.id, 'kiosk_name', v_k.name,
                            'facility_id', v_f.id, 'org_id', v_f.org_id, 'facility_name', v_f.name, 'timezone', v_f.timezone,
                            'badge_signin', v_f.badge_signin);
end;
$$;

-- The organisation export must never include a badge hash (it is a credential, like the PIN hash).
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

revoke all on function public.set_badge_signin(uuid, boolean), public.register_staff_badge(uuid, text), public.remove_staff_badge(uuid),
  public.anonymise_staff(uuid), public.resolve_badge(uuid, text, text, uuid), public.export_organisation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_badge_signin(uuid, boolean), public.register_staff_badge(uuid, text), public.remove_staff_badge(uuid),
  public.anonymise_staff(uuid) to authenticated;
grant execute on function public.resolve_badge(uuid, text, text, uuid), public.export_organisation(uuid) to service_role;
