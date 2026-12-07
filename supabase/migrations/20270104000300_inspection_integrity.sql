-- Stage 4, part 3: integrity flags and supervisor verification (D-066).
-- After each staff inspection the database checks a few simple rules. A rule that trips makes a REVIEW ITEM for a manager (never a penalty: nothing is blocked, no one is
-- marked down automatically). The manager resolves it with a short note. Separately, a manager can verify a finished inspection (or say it was not accepted, with a reason).
-- Rules: too_fast (under 3 seconds per answer, at least 10 seconds), identical_answers (same answers as the last two runs of this inspection by the same person),
-- burst (3 or more inspections by one person within 5 minutes), retrospective (more than an hour between start and finish), missing_evidence (a failed inspection with
-- no photo), reused_photo (the same file as an earlier inspection, or one that looks nearly identical to a photo of a DIFFERENT item).
-- Not built: "QR mismatch": staff inspections always start from the item's own label, so it cannot happen yet.

create table public.inspection_flags (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null,
  run_id uuid not null references public.inspection_runs (id),
  kind text not null check (kind in ('too_fast', 'identical_answers', 'burst', 'retrospective', 'missing_evidence', 'reused_photo')),
  detail text not null check (char_length(detail) <= 200),
  created_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text check (resolution_note is null or char_length(resolution_note) between 5 and 300),
  unique (run_id, kind),
  check ((resolved_at is null) = (resolved_by is null) and (resolved_at is null) = (resolution_note is null))
);
create index inspection_flags_org_fk on public.inspection_flags (org_id);
create index inspection_flags_facility_open on public.inspection_flags (facility_id, created_at desc) where resolved_at is null;
alter table public.inspection_flags enable row level security;
revoke all on public.inspection_flags from public, anon, authenticated, service_role;

-- A review item can be resolved once, and never deleted or changed otherwise.
create function public._inspection_flag_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'inspection_flags is append-only' using errcode = '42501'; end if;
  if (new.id, new.org_id, new.facility_id, new.run_id, new.kind, new.detail, new.created_at) is distinct from (old.id, old.org_id, old.facility_id, old.run_id, old.kind, old.detail, old.created_at)
     or old.resolved_at is not null then
    raise exception 'inspection_flags is append-only' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger inspection_flags_guard before update or delete on public.inspection_flags for each row execute function public._inspection_flag_guard();
create trigger inspection_flags_no_truncate before truncate on public.inspection_flags for each statement execute function public._inspection_flag_guard();

create table public.inspection_verifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null,
  run_id uuid not null unique references public.inspection_runs (id),
  decision text not null check (decision in ('verified', 'not_accepted')),
  note text check (note is null or char_length(note) <= 300),
  verified_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  check (decision = 'verified' or char_length(coalesce(note, '')) >= 5)
);
create index inspection_verifications_org_fk on public.inspection_verifications (org_id);
alter table public.inspection_verifications enable row level security;
revoke all on public.inspection_verifications from public, anon, authenticated, service_role;
create trigger inspection_verifications_no_change before update or delete on public.inspection_verifications for each row execute function public._append_only_ledger();
create trigger inspection_verifications_no_truncate before truncate on public.inspection_verifications for each statement execute function public._append_only_ledger();

create function public._inspection_flags_compute(p_run uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r public.inspection_runs; n_ans integer; v_total integer := 0; v_n integer; v_cnt integer; v_when timestamptz; v_kind text;
begin
  select * into r from public.inspection_runs where id = p_run;
  if r.id is null then return 0; end if;
  select count(*) into n_ans from jsonb_object_keys(r.answers);

  if r.duration_seconds < greatest(10, 3 * n_ans) then
    insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values (r.org_id, r.facility_id, r.id, 'too_fast', format('Finished in %s seconds with %s answers.', r.duration_seconds, n_ans)) on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;

  select count(*) into v_cnt from (select x.answers from public.inspection_runs x where x.plan_id = r.plan_id and x.staff_id = r.staff_id and x.id <> r.id and x.finished_at < r.finished_at
                                    order by x.finished_at desc limit 2) y where y.answers = r.answers;
  if v_cnt = 2 then
    insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values (r.org_id, r.facility_id, r.id, 'identical_answers', 'The answers are the same as the last two times this person did this inspection.') on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;

  select count(*) into v_cnt from public.inspection_runs x where x.staff_id = r.staff_id and x.finished_at between r.finished_at - interval '5 minutes' and r.finished_at;
  if v_cnt >= 3 then
    insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values (r.org_id, r.facility_id, r.id, 'burst', format('%s inspections finished by this person within 5 minutes.', v_cnt)) on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;

  if r.finished_at - r.started_at > interval '60 minutes' then
    insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values (r.org_id, r.facility_id, r.id, 'retrospective', format('Finished %s minutes after it was started.', floor(extract(epoch from (r.finished_at - r.started_at)) / 60)::int)) on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;

  if r.outcome = 'fail' and not exists (select 1 from public.inspection_evidence e where e.run_id = r.id and e.confirmed_at is not null) then
    insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values (r.org_id, r.facility_id, r.id, 'missing_evidence', 'A failed inspection with no photo.') on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;

  -- Same file as any earlier photo in this facility; or a photo that looks nearly identical to one of a different item (advisory: the look-alike fingerprint is made in the browser).
  select o.created_at, case when o.sha256 = e.sha256 then 'same' else 'alike' end into v_when, v_kind
    from public.inspection_evidence e
    join public.inspection_evidence o on o.facility_id = e.facility_id and o.session_id <> e.session_id and o.created_at < e.created_at
    join public.inspection_sessions os on os.id = o.session_id
   where e.run_id = r.id and e.confirmed_at is not null
     and (o.sha256 = e.sha256 or (o.dhash is not null and e.dhash is not null and os.asset_id <> r.asset_id
                                  and bit_count(('x' || o.dhash)::bit(64) # ('x' || e.dhash)::bit(64)) <= 3))
   order by (o.sha256 = e.sha256) desc, o.created_at desc limit 1;
  if v_kind is not null then
    insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values (r.org_id, r.facility_id, r.id, 'reused_photo',
      case v_kind when 'same' then 'A photo is the same file as one from an earlier inspection (' || to_char(v_when at time zone 'UTC', 'YYYY-MM-DD') || ').'
                  else 'A photo looks nearly identical to a photo of a different item (' || to_char(v_when at time zone 'UTC', 'YYYY-MM-DD') || ').' end) on conflict do nothing;
    get diagnostics v_n = row_count; v_total := v_total + v_n;
  end if;
  return v_total;
end;
$$;

-- ------------------------------------------------------------------ manager side
create function public.inspection_flags_list(p_facility uuid, p_include_resolved boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'view');
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select f.id, f.kind, f.detail, f.created_at, f.run_id, f.resolved_at, f.resolution_note, a.name as asset_name, mp.title as plan_title, s.display_name as staff_name
      from public.inspection_flags f join public.inspection_runs r on r.id = f.run_id join public.assets a on a.id = r.asset_id and a.facility_id = r.facility_id
      join public.maintenance_plans mp on mp.id = r.plan_id join public.staff s on s.id = r.staff_id and s.facility_id = r.facility_id
     where f.facility_id = p_facility and (coalesce(p_include_resolved, false) or f.resolved_at is null)
     order by f.created_at desc limit 100) x), '[]'::jsonb);
end;
$$;

create function public.inspection_run_review(p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r public.inspection_runs;
begin
  select * into r from public.inspection_runs where id = p_run;
  if r.id is null then raise exception 'Inspection record not found'; end if;
  perform public._require_permission(r.org_id, r.facility_id, 'view');
  return jsonb_build_object(
    'flags', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'detail', f.detail, 'resolved_at', f.resolved_at, 'resolution_note', f.resolution_note) order by f.created_at)
                         from public.inspection_flags f where f.run_id = r.id), '[]'::jsonb),
    'verification', (select jsonb_build_object('decision', v.decision, 'note', v.note, 'at', v.created_at) from public.inspection_verifications v where v.run_id = r.id));
end;
$$;

create function public.inspection_flag_resolve(p_flag uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f public.inspection_flags; v_note text := btrim(coalesce(p_note, '')); v_plan uuid;
begin
  select * into f from public.inspection_flags where id = p_flag;
  if f.id is null then raise exception 'Review item not found'; end if;
  perform public._require_any_permission(f.org_id, f.facility_id, array['manage_assets', 'manage_jobs']);
  if f.resolved_at is not null then raise exception 'That review item is already resolved'; end if;
  if char_length(v_note) not between 5 and 300 then raise exception 'Write a short note (5 to 300 characters) saying what you found'; end if;
  update public.inspection_flags set resolved_at = clock_timestamp(), resolved_by = (select auth.uid()), resolution_note = v_note where id = f.id;
  select plan_id into v_plan from public.inspection_runs where id = f.run_id;
  perform public._audit(f.org_id, f.facility_id, 'maintenance_plan_changed', v_plan, left('Review item resolved (' || f.kind || ')', 200));
end;
$$;

create function public.inspection_verify(p_run uuid, p_decision text, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r public.inspection_runs; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into r from public.inspection_runs where id = p_run;
  if r.id is null then raise exception 'Inspection record not found'; end if;
  perform public._require_any_permission(r.org_id, r.facility_id, array['manage_assets', 'manage_jobs']);
  if p_decision is null or p_decision not in ('verified', 'not_accepted') then raise exception 'Choose verified or not accepted'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'Write a short note (up to 300 characters)'; end if;
  if p_decision = 'not_accepted' and char_length(coalesce(v_note, '')) < 5 then raise exception 'Say why it was not accepted (at least 5 characters)'; end if;
  if exists (select 1 from public.inspection_verifications where run_id = r.id) then raise exception 'This inspection has already been reviewed'; end if;
  insert into public.inspection_verifications (org_id, facility_id, run_id, decision, note, verified_by) values (r.org_id, r.facility_id, r.id, p_decision, v_note, (select auth.uid()));
  perform public._audit(r.org_id, r.facility_id, 'maintenance_plan_changed', r.plan_id, case p_decision when 'verified' then 'Inspection verified' else 'Inspection not accepted' end);
end;
$$;

-- The list of staff inspections now also says how many review items are open and what the manager decided.
create or replace function public.inspection_runs_list(p_facility uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'view');
  return coalesce((select jsonb_agg(x order by x.finished_at desc) from (
    select r.id, r.finished_at, r.started_at, r.duration_seconds, r.outcome, r.qr_verified, mp.title as plan_title, a.name as asset_name, s.display_name as staff_name, r.note,
           (select count(*) from public.inspection_evidence e where e.run_id = r.id and e.confirmed_at is not null and e.purged_at is null)::int as photos,
           (select count(*) from public.inspection_flags f where f.run_id = r.id and f.resolved_at is null)::int as open_flags,
           (select v.decision from public.inspection_verifications v where v.run_id = r.id) as verification
      from public.inspection_runs r join public.maintenance_plans mp on mp.id = r.plan_id join public.assets a on a.id = r.asset_id and a.facility_id = r.facility_id
      join public.staff s on s.id = r.staff_id and s.facility_id = r.facility_id
     where r.facility_id = p_facility order by r.finished_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end;
$$;

-- Finishing an inspection now also runs the checks (advice only; a problem in a check never stops the inspection being recorded).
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
  -- Integrity checks are advice for a manager: whatever happens in them, the inspection is already recorded.
  begin perform public._inspection_flags_compute(v_run); exception when others then null; end;
  return jsonb_build_object('ok', true, 'outcome', p_outcome, 'run_id', v_run);
end;
$$;

revoke all on function public._inspection_flag_guard(), public._inspection_flags_compute(uuid), public.inspection_flags_list(uuid, boolean), public.inspection_run_review(uuid),
  public.inspection_flag_resolve(uuid, text), public.inspection_verify(uuid, text, text), public.inspection_runs_list(uuid, integer), public.inspection_finish(text, jsonb, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.inspection_flags_list(uuid, boolean), public.inspection_run_review(uuid), public.inspection_flag_resolve(uuid, text),
  public.inspection_verify(uuid, text, text), public.inspection_runs_list(uuid, integer) to authenticated;
grant execute on function public.inspection_finish(text, jsonb, text, text) to service_role;
