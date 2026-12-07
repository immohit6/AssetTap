-- Stage 4, part 2: photo evidence for staff inspections (D-065).
-- Photos live in a PRIVATE storage bucket. Staff have no accounts, so nobody (staff or manager) is ever given direct access to the bucket: the server uploads
-- with its own key, and a manager sees a photo only through a short-lived link the server makes after the database confirms they may view that facility.
-- Every photo is kept 12 months and then deleted (a manager can mark one "keep"). The file's SHA-256 is stored so a reused photo can be spotted (part 3).
-- Photos are re-encoded in the browser (this removes location and camera details). On-screen guidance says: photograph the equipment only, never residents.

alter table public.maintenance_plans add column evidence_required boolean not null default false;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('inspection-evidence', 'inspection-evidence', false, 3145728, array['image/jpeg'])
      on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];
  end if;
end $$;

create table public.inspection_evidence (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null,
  session_id uuid not null references public.inspection_sessions (id),
  run_id uuid references public.inspection_runs (id),
  storage_path text not null unique check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  dhash text check (dhash is null or dhash ~ '^[0-9a-f]{16}$'),
  bytes integer not null check (bytes between 1 and 3145728),
  created_at timestamptz not null default clock_timestamp(),
  confirmed_at timestamptz,
  retention_until timestamptz not null,
  keep boolean not null default false,
  kept_by uuid,
  purged_at timestamptz
);
create index inspection_evidence_org_fk on public.inspection_evidence (org_id);
create index inspection_evidence_session_fk on public.inspection_evidence (session_id);
create index inspection_evidence_run_fk on public.inspection_evidence (run_id) where run_id is not null;
create index inspection_evidence_facility_idx on public.inspection_evidence (facility_id, created_at desc);
create index inspection_evidence_sha_idx on public.inspection_evidence (facility_id, sha256);
create index inspection_evidence_purge_idx on public.inspection_evidence (retention_until) where purged_at is null and not keep;
alter table public.inspection_evidence enable row level security;
revoke all on public.inspection_evidence from public, anon, authenticated, service_role;

-- A photo record can only move forward: confirmed, attached to its run, kept, or purged. Nothing else changes, and a confirmed record is never deleted.
create function public._evidence_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.confirmed_at is not null then raise exception 'inspection_evidence is append-only' using errcode = '42501'; end if;
    return old;
  end if;
  if tg_op = 'TRUNCATE' then raise exception 'inspection_evidence is append-only' using errcode = '42501'; end if;
  if (new.id, new.org_id, new.facility_id, new.session_id, new.storage_path, new.sha256, new.dhash, new.bytes, new.created_at, new.retention_until)
     is distinct from (old.id, old.org_id, old.facility_id, old.session_id, old.storage_path, old.sha256, old.dhash, old.bytes, old.created_at, old.retention_until)
     or (old.run_id is not null and new.run_id is distinct from old.run_id) or (old.confirmed_at is not null and new.confirmed_at is distinct from old.confirmed_at)
     or (old.purged_at is not null and new.purged_at is distinct from old.purged_at) then
    raise exception 'inspection_evidence is append-only' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger inspection_evidence_guard before update or delete on public.inspection_evidence for each row execute function public._evidence_guard();
create trigger inspection_evidence_no_truncate before truncate on public.inspection_evidence for each statement execute function public._evidence_guard();

-- ------------------------------------------------------------------ staff side (service role, through the server)
create function public.inspection_evidence_begin(p_run_token text, p_sha256 text, p_dhash text, p_bytes integer) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare v_s public.inspection_sessions; v_id uuid := gen_random_uuid(); v_path text; v_now timestamptz := clock_timestamp();
begin
  if p_run_token is null or p_run_token !~ '^[0-9a-f]{64}$' or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
     or (p_dhash is not null and p_dhash !~ '^[0-9a-f]{16}$') or p_bytes is null or p_bytes not between 1 and 3145728 then
    return public._fail('bad_request', 'That photo could not be used. Please take it again.');
  end if;
  select * into v_s from public.inspection_sessions where token_hash = encode(digest(p_run_token, 'sha256'), 'hex') for update;
  if v_s.id is null or v_s.finished_at is not null then return public._fail('inspection_unknown', 'This inspection could not be found. Please start again.'); end if;
  if v_s.expires_at < v_now then return public._fail('inspection_expired', 'This inspection took too long and has expired. Please start again.'); end if;
  if exists (select 1 from public.inspection_evidence e where e.session_id = v_s.id and e.sha256 = p_sha256) then
    return public._fail('photo_duplicate', 'That photo has already been added to this inspection.');
  end if;
  if (select count(*) from public.inspection_evidence e where e.session_id = v_s.id) >= 5 then
    return public._fail('photo_limit', 'An inspection can have up to 5 photos.');
  end if;
  v_path := v_s.org_id || '/' || v_s.facility_id || '/' || v_s.id || '/' || v_id || '.jpg';
  insert into public.inspection_evidence (id, org_id, facility_id, session_id, storage_path, sha256, dhash, bytes, created_at, retention_until)
    values (v_id, v_s.org_id, v_s.facility_id, v_s.id, v_path, p_sha256, p_dhash, p_bytes, v_now, v_now + interval '12 months');
  return jsonb_build_object('ok', true, 'id', v_id, 'path', v_path);
end;
$$;

create function public.inspection_evidence_confirm(p_id uuid) returns boolean
language sql security definer set search_path = public, pg_temp
as $$ with u as (update public.inspection_evidence set confirmed_at = clock_timestamp() where id = p_id and confirmed_at is null and purged_at is null returning 1) select exists (select 1 from u); $$;

-- The file did not upload: forget the record (only possible while it is unconfirmed).
create function public.inspection_evidence_discard(p_id uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$ delete from public.inspection_evidence where id = p_id and confirmed_at is null; $$;

-- ------------------------------------------------------------------ manager side
create function public.set_maintenance_plan_evidence_required(p_plan_id uuid, p_required boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_plan public.maintenance_plans;
begin
  select * into v_plan from public.maintenance_plans where id = p_plan_id;
  if v_plan.id is null then raise exception 'Inspection not found'; end if;
  perform public._require_any_permission(v_plan.org_id, v_plan.facility_id, array['manage_assets', 'manage_jobs']);
  update public.maintenance_plans set evidence_required = coalesce(p_required, false) where id = v_plan.id;
  perform public._audit(v_plan.org_id, v_plan.facility_id, 'maintenance_plan_changed', v_plan.id,
    left(v_plan.title, 80) || case when coalesce(p_required, false) then ': photo required' else ': photo not required' end);
end;
$$;

-- The photos of one run: who may see them is decided here (view permission on the run's facility). The server then makes a short link.
create function public.inspection_run_evidence(p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r public.inspection_runs;
begin
  select * into r from public.inspection_runs where id = p_run;
  if r.id is null then raise exception 'Inspection record not found'; end if;
  perform public._require_permission(r.org_id, r.facility_id, 'view');
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'path', e.storage_path, 'taken_at', e.confirmed_at, 'keep', e.keep, 'retention_until', e.retention_until) order by e.created_at)
                     from public.inspection_evidence e where e.run_id = r.id and e.confirmed_at is not null and e.purged_at is null), '[]'::jsonb);
end;
$$;

create function public.inspection_evidence_keep(p_evidence uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare e public.inspection_evidence; v_title text;
begin
  select * into e from public.inspection_evidence where id = p_evidence;
  if e.id is null or e.purged_at is not null then raise exception 'That photo is no longer available'; end if;
  perform public._require_any_permission(e.org_id, e.facility_id, array['manage_assets', 'manage_jobs']);
  update public.inspection_evidence set keep = coalesce(p_keep, false), kept_by = case when coalesce(p_keep, false) then (select auth.uid()) else null end where id = e.id;
  select mp.title into v_title from public.inspection_runs r join public.maintenance_plans mp on mp.id = r.plan_id where r.id = e.run_id;
  perform public._audit(e.org_id, e.facility_id, 'maintenance_plan_changed', (select r.plan_id from public.inspection_runs r where r.id = e.run_id),
    left(coalesce(v_title, 'Inspection'), 80) || case when coalesce(p_keep, false) then ': photo kept beyond 12 months' else ': photo no longer kept' end);
end;
$$;

-- Manager list gains the photo count.
create or replace function public.inspection_runs_list(p_facility uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'view');
  return coalesce((select jsonb_agg(x order by x.finished_at desc) from (
    select r.id, r.finished_at, r.started_at, r.duration_seconds, r.outcome, r.qr_verified, mp.title as plan_title, a.name as asset_name, s.display_name as staff_name, r.note,
           (select count(*) from public.inspection_evidence e where e.run_id = r.id and e.confirmed_at is not null and e.purged_at is null)::int as photos
      from public.inspection_runs r join public.maintenance_plans mp on mp.id = r.plan_id join public.assets a on a.id = r.asset_id and a.facility_id = r.facility_id
      join public.staff s on s.id = r.staff_id and s.facility_id = r.facility_id
     where r.facility_id = p_facility order by r.finished_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end;
$$;

-- Clean-up (run by the daily job): photos past their retention date that nobody marked "keep", and uploads that never completed.
create function public.evidence_purge_due(p_now timestamptz, p_limit integer default 200) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'path', x.storage_path)), '[]'::jsonb)
    from (select e.id, e.storage_path from public.inspection_evidence e
           where e.purged_at is null and not e.keep and (e.retention_until <= p_now or (e.confirmed_at is null and e.created_at <= p_now - interval '1 day'))
           order by e.retention_until limit least(greatest(coalesce(p_limit, 200), 1), 500)) x;
$$;

create function public.evidence_mark_purged(p_ids uuid[]) returns integer
language sql security definer set search_path = public, pg_temp
as $$ with u as (update public.inspection_evidence set purged_at = clock_timestamp() where id = any (coalesce(p_ids, '{}')) and purged_at is null and not keep returning 1) select count(*)::int from u; $$;

-- Finishing now also checks the plan's "photo required" setting and attaches the photos to the run.
create or replace function public.inspection_finish(p_run_token text, p_answers jsonb, p_outcome text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_s public.inspection_sessions; v_ver public.form_template_versions; v_plan public.maintenance_plans; v_asset public.assets; v_fac public.facilities; v_staff public.staff;
  v_now timestamptz := clock_timestamp(); v_err text; v_note text := nullif(left(btrim(coalesce(p_note, '')), 200), ''); v_dur integer; v_run uuid;
  v_hash text; v_need boolean;
begin
  if p_run_token is null or p_run_token !~ '^[0-9a-f]{64}$' then return public._fail('bad_request', 'Invalid request.'); end if;
  v_hash := encode(digest(p_run_token, 'sha256'), 'hex');
  select * into v_s from public.inspection_sessions where token_hash = v_hash for update;
  if v_s.id is null then return public._fail('inspection_unknown', 'This inspection could not be found. Please start again.'); end if;
  if v_s.finished_at is not null then
    -- finishing twice (a double tap or a retry) gives the same answer and records nothing more
    return jsonb_build_object('ok', true, 'already', true, 'outcome', (select outcome from public.inspection_runs where session_id = v_s.id));
  end if;
  if v_s.expires_at < v_now then return public._fail('inspection_expired', 'This inspection took too long and has expired. Please start again.'); end if;
  if p_outcome is null or p_outcome not in ('pass', 'fail') then return public._fail('bad_request', 'Choose pass or fail.'); end if;
  select * into v_staff from public.staff where id = v_s.staff_id and facility_id = v_s.facility_id;
  if not v_staff.active then return public._fail('access_not_active', 'Your access is not active. Ask a manager.'); end if;
  select * into v_ver from public.form_template_versions where id = v_s.template_version_id;
  v_err := public._form_answers_error(v_ver.definition, p_answers);
  if v_err is not null then return public._fail('answers_invalid', v_err); end if;
  if p_outcome = 'pass' and exists (select 1 from jsonb_each(p_answers) e where e.value = '"fail"'::jsonb) then
    return public._fail('answers_invalid', 'An item is marked as failed, so the inspection cannot pass.');
  end if;
  select * into v_plan from public.maintenance_plans where id = v_s.plan_id for update;
  if v_plan.evidence_required and not exists (select 1 from public.inspection_evidence e where e.session_id = v_s.id and e.confirmed_at is not null) then
    return public._fail('evidence_required', 'This inspection needs at least one photo of the equipment. Add a photo, then finish.');
  end if;
  select * into v_asset from public.assets where id = v_s.asset_id and facility_id = v_s.facility_id for update;
  select * into v_fac from public.facilities where id = v_s.facility_id;
  v_dur := greatest(0, floor(extract(epoch from (v_now - v_s.started_at)))::integer);
  insert into public.inspection_runs (org_id, facility_id, plan_id, asset_id, staff_id, session_id, template_version_id, qr_verified, started_at, finished_at, duration_seconds, outcome, answers, note)
    values (v_s.org_id, v_s.facility_id, v_s.plan_id, v_s.asset_id, v_s.staff_id, v_s.id, v_s.template_version_id, true, v_s.started_at, v_now, v_dur, p_outcome, p_answers, v_note)
    returning id into v_run;
  update public.inspection_sessions set finished_at = v_now where id = v_s.id;
  update public.inspection_evidence set run_id = v_run where session_id = v_s.id;
  -- the same plan, history and asset effects as a manager's inspection, so existing pages and alerts keep working
  insert into public.maintenance_records (org_id, facility_id, plan_id, asset_id, result, checklist_results, note, done_by, done_at)
    values (v_s.org_id, v_s.facility_id, v_s.plan_id, v_s.asset_id, p_outcome, '[]'::jsonb, left(coalesce(v_note, 'Staff inspection: ' || v_staff.display_name), 200), null, v_now);
  if p_outcome = 'pass' then
    update public.maintenance_plans set last_done_at = v_now, next_due_at = public._add_local_days(v_fac.timezone, v_now, v_plan.interval_days) where id = v_plan.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, note, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_s.staff_id, 'inspection_passed', left(v_plan.title, 200), v_now);
  else
    update public.maintenance_plans set last_done_at = v_now, next_due_at = least(next_due_at, v_now) where id = v_plan.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, note, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_s.staff_id, 'inspection_failed', left(v_plan.title || coalesce(': ' || v_note, ''), 200), v_now);
    if v_asset.status = 'available' then
      update public.assets set status = 'faulty', updated_at = v_now where id = v_asset.id;
      insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, note, created_at)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_s.staff_id, 'fault_reported', left('Failed inspection: ' || v_plan.title, 200), v_now);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'outcome', p_outcome, 'run_id', v_run);
end;
$$;
-- One photo's storage path, after the view-permission check. The server streams the file itself: nobody is ever given a storage link.
create function public.inspection_evidence_get(p_evidence uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare e public.inspection_evidence;
begin
  select * into e from public.inspection_evidence where id = p_evidence and confirmed_at is not null and purged_at is null;
  if e.id is null then raise exception 'That photo is no longer available'; end if;
  perform public._require_permission(e.org_id, e.facility_id, 'view');
  return e.storage_path;
end;
$$;

-- The start function now also says whether this inspection needs a photo.
create or replace function public.inspection_start(p_qr_token text, p_employee_ref text, p_pin_hash text, p_source_key text, p_plan_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
  v_asset public.assets; v_fac public.facilities; v_plan public.maintenance_plans; v_person public.people; v_staff public.staff; v_ver public.form_template_versions;
  v_source text; v_now timestamptz; v_blocked jsonb; v_token text; v_id uuid;
begin
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' or p_qr_token is null or p_plan_id is null then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  select * into v_asset from public.assets where qr_token = p_qr_token;
  if v_asset.id is null then return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.'); end if;
  select * into v_fac from public.facilities where id = v_asset.facility_id;
  v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  -- the same lock order and the same sign-in counters as collecting an item: a wrong PIN here counts against the same limits
  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  perform pg_advisory_xact_lock(hashtextextended('assettap:id:' || v_fac.id::text || ':' || v_emp, 0));
  v_now := clock_timestamp();
  v_blocked := public._signin_blocked(v_fac.id, v_source, v_emp, v_now);
  if v_blocked is not null then return v_blocked; end if;
  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
   where p.org_id = v_fac.org_id and lower(p.employee_ref) = v_emp;
  if v_person.id is null or v_person.credential_state <> 'active' or v_person.pin_hash is distinct from p_pin_hash then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, false, v_emp);
    return public._fail('invalid_pin', 'That ID or PIN didn''t work. Check both and try again.');
  end if;
  select * into v_staff from public.staff where person_id = v_person.id and facility_id = v_fac.id and active;
  insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, true, v_emp);
  if v_staff.category <> 'permanent' and public._staff_access_state(v_staff.id, v_now) <> 'active' then
    return public._fail('access_not_active', 'Your access is not active. Ask a manager.');
  end if;
  if v_asset.status = 'retired' then return public._fail('asset_retired', 'This item has been retired.'); end if;
  select * into v_plan from public.maintenance_plans where id = p_plan_id and asset_id = v_asset.id and facility_id = v_fac.id;
  if v_plan.id is null or not v_plan.active or v_plan.template_id is null then return public._fail('inspection_unavailable', 'That inspection is not available for this item.'); end if;
  select * into v_ver from public.form_template_versions where template_id = v_plan.template_id and status = 'published';
  if v_ver.id is null then return public._fail('inspection_unavailable', 'That inspection is not available for this item.'); end if;
  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.inspection_sessions (org_id, facility_id, plan_id, asset_id, staff_id, template_version_id, token_hash, started_at, expires_at)
    values (v_fac.org_id, v_fac.id, v_plan.id, v_asset.id, v_staff.id, v_ver.id, encode(digest(v_token, 'sha256'), 'hex'), v_now, v_now + interval '2 hours')
    returning id into v_id;
  return jsonb_build_object('ok', true, 'run_token', v_token, 'plan_title', v_plan.title, 'asset_name', v_asset.name, 'staff_name', v_staff.display_name,
                            'definition', v_ver.definition, 'evidence_required', v_plan.evidence_required, 'started_at', v_now, 'expires_at', v_now + interval '2 hours');
end;
$$;

revoke all on function public._evidence_guard(), public.inspection_evidence_begin(text, text, text, integer), public.inspection_evidence_confirm(uuid), public.inspection_evidence_discard(uuid),
  public.set_maintenance_plan_evidence_required(uuid, boolean), public.inspection_run_evidence(uuid), public.inspection_evidence_keep(uuid, boolean),
  public.inspection_runs_list(uuid, integer), public.evidence_purge_due(timestamptz, integer), public.evidence_mark_purged(uuid[]), public.inspection_finish(text, jsonb, text, text),
  public.inspection_evidence_get(uuid), public.inspection_start(text, text, text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_maintenance_plan_evidence_required(uuid, boolean), public.inspection_run_evidence(uuid), public.inspection_evidence_keep(uuid, boolean),
  public.inspection_runs_list(uuid, integer), public.inspection_evidence_get(uuid) to authenticated;
grant execute on function public.inspection_evidence_begin(text, text, text, integer), public.inspection_evidence_confirm(uuid), public.inspection_evidence_discard(uuid),
  public.evidence_purge_due(timestamptz, integer), public.evidence_mark_purged(uuid[]), public.inspection_finish(text, jsonb, text, text), public.inspection_start(text, text, text, text, uuid) to service_role;
