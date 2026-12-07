-- Stage 4, part 1: staff-performed inspections from a template, with QR proof of presence (D-064).
-- Extends the existing maintenance plans (nothing is replaced): a plan can be linked to a published inspection template. Staff scan the item's QR label,
-- sign in with their own ID and PIN, fill in the form, and the result goes through the same plan / asset / history path as a manager's inspection.
-- Start and finish times come from the server clock. Finished runs are append-only. No photos yet (part 2) and no integrity flags yet (part 3).

alter table public.maintenance_plans add column template_id uuid references public.form_templates (id);
create index maintenance_plans_template_fk on public.maintenance_plans (template_id) where template_id is not null;

-- A started inspection. The staff member holds a one-time token (only its hash is stored). It can be finished once, within 2 hours.
create table public.inspection_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null,
  plan_id uuid not null references public.maintenance_plans (id),
  asset_id uuid not null,
  staff_id uuid not null,
  template_version_id uuid not null references public.form_template_versions (id),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  finished_at timestamptz,
  foreign key (asset_id, facility_id) references public.assets (id, facility_id),
  foreign key (staff_id, facility_id) references public.staff (id, facility_id)
);
create index inspection_sessions_org_fk on public.inspection_sessions (org_id);
create index inspection_sessions_plan_fk on public.inspection_sessions (plan_id);
create index inspection_sessions_asset_fk on public.inspection_sessions (asset_id, facility_id);
create index inspection_sessions_staff_fk on public.inspection_sessions (staff_id, facility_id);
create index inspection_sessions_version_fk on public.inspection_sessions (template_version_id);
alter table public.inspection_sessions enable row level security;
revoke all on public.inspection_sessions from public, anon, authenticated, service_role;

-- The finished record. QR proof: the asset was found from its own QR label token in the same request that started the inspection.
create table public.inspection_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  facility_id uuid not null,
  plan_id uuid not null references public.maintenance_plans (id),
  asset_id uuid not null,
  staff_id uuid not null,
  session_id uuid not null unique references public.inspection_sessions (id),
  template_version_id uuid not null references public.form_template_versions (id),
  qr_verified boolean not null,
  started_at timestamptz not null,
  finished_at timestamptz not null,
  duration_seconds integer not null check (duration_seconds >= 0),
  outcome text not null check (outcome in ('pass', 'fail')),
  answers jsonb not null check (pg_column_size(answers) <= 20000),
  note text check (note is null or char_length(note) <= 200),
  foreign key (asset_id, facility_id) references public.assets (id, facility_id),
  foreign key (staff_id, facility_id) references public.staff (id, facility_id)
);
create index inspection_runs_org_fk on public.inspection_runs (org_id);
create index inspection_runs_plan_idx on public.inspection_runs (plan_id, finished_at desc);
create index inspection_runs_asset_fk on public.inspection_runs (asset_id, facility_id);
create index inspection_runs_staff_fk on public.inspection_runs (staff_id, facility_id);
create index inspection_runs_version_fk on public.inspection_runs (template_version_id);
create index inspection_runs_facility_time on public.inspection_runs (facility_id, finished_at desc);
alter table public.inspection_runs enable row level security;
create policy inspection_runs_select on public.inspection_runs for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
grant select on public.inspection_runs to authenticated;
create trigger inspection_runs_no_change before update or delete on public.inspection_runs for each row execute function public._append_only_ledger();
create trigger inspection_runs_no_truncate before truncate on public.inspection_runs for each statement execute function public._append_only_ledger();

-- ------------------------------------------------------------------ manager: link a plan to a template
create function public.set_maintenance_plan_template(p_plan_id uuid, p_template uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_plan public.maintenance_plans; t public.form_templates;
begin
  select * into v_plan from public.maintenance_plans where id = p_plan_id;
  if v_plan.id is null then raise exception 'Inspection not found'; end if;
  perform public._require_any_permission(v_plan.org_id, v_plan.facility_id, array['manage_assets', 'manage_jobs']);
  if p_template is not null then
    if not public._facility_has_feature(v_plan.facility_id, 'form_templates') then raise exception 'Templates are not part of this facility''s plan.'; end if;
    select * into t from public.form_templates where id = p_template;
    if t.id is null or t.kind <> 'inspection' or t.archived_at is not null or (t.org_id is not null and t.facility_id <> v_plan.facility_id) then
      raise exception 'Choose an inspection template for this facility.';
    end if;
    if not exists (select 1 from public.form_template_versions v where v.template_id = t.id and v.status = 'published') then raise exception 'That template has no published version yet.'; end if;
  end if;
  update public.maintenance_plans set template_id = p_template where id = v_plan.id;
  perform public._audit(v_plan.org_id, v_plan.facility_id, 'maintenance_plan_changed', v_plan.id,
    left(v_plan.title, 80) || case when p_template is null then ': template removed' else ': template set' end);
end;
$$;

-- ------------------------------------------------------------------ staff (service role only, through the server)
-- The inspections a staff member could do on this item: only titles and due dates, before any sign-in.
create function public.inspection_plans_for_asset(p_qr_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('plan_id', mp.id, 'title', mp.title, 'due_at', mp.next_due_at, 'overdue', mp.next_due_at <= now()) order by mp.next_due_at), '[]'::jsonb)
    from public.assets a join public.maintenance_plans mp on mp.asset_id = a.id and mp.facility_id = a.facility_id
   where a.qr_token = p_qr_token and a.status <> 'retired' and mp.active and mp.template_id is not null
     and exists (select 1 from public.form_template_versions v where v.template_id = mp.template_id and v.status = 'published');
$$;

create function public.inspection_start(p_qr_token text, p_employee_ref text, p_pin_hash text, p_source_key text, p_plan_id uuid) returns jsonb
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
                            'definition', v_ver.definition, 'started_at', v_now, 'expires_at', v_now + interval '2 hours');
end;
$$;

create function public.inspection_finish(p_run_token text, p_answers jsonb, p_outcome text, p_note text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_s public.inspection_sessions; v_ver public.form_template_versions; v_plan public.maintenance_plans; v_asset public.assets; v_fac public.facilities; v_staff public.staff;
  v_now timestamptz := clock_timestamp(); v_err text; v_note text := nullif(left(btrim(coalesce(p_note, '')), 200), ''); v_dur integer; v_run uuid;
  v_hash text;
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
  select * into v_asset from public.assets where id = v_s.asset_id and facility_id = v_s.facility_id for update;
  select * into v_fac from public.facilities where id = v_s.facility_id;
  v_dur := greatest(0, floor(extract(epoch from (v_now - v_s.started_at)))::integer);
  insert into public.inspection_runs (org_id, facility_id, plan_id, asset_id, staff_id, session_id, template_version_id, qr_verified, started_at, finished_at, duration_seconds, outcome, answers, note)
    values (v_s.org_id, v_s.facility_id, v_s.plan_id, v_s.asset_id, v_s.staff_id, v_s.id, v_s.template_version_id, true, v_s.started_at, v_now, v_dur, p_outcome, p_answers, v_note)
    returning id into v_run;
  update public.inspection_sessions set finished_at = v_now where id = v_s.id;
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

-- Manager list of recent staff-performed inspections for a facility (who, which item, how long, pass or fail).
create function public.inspection_runs_list(p_facility uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'view');
  return coalesce((select jsonb_agg(x order by x.finished_at desc) from (
    select r.id, r.finished_at, r.started_at, r.duration_seconds, r.outcome, r.qr_verified, mp.title as plan_title, a.name as asset_name, s.display_name as staff_name, r.note
      from public.inspection_runs r join public.maintenance_plans mp on mp.id = r.plan_id join public.assets a on a.id = r.asset_id and a.facility_id = r.facility_id
      join public.staff s on s.id = r.staff_id and s.facility_id = r.facility_id
     where r.facility_id = p_facility order by r.finished_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end;
$$;

revoke all on function public.set_maintenance_plan_template(uuid, uuid), public.inspection_plans_for_asset(text), public.inspection_start(text, text, text, text, uuid),
  public.inspection_finish(text, jsonb, text, text), public.inspection_runs_list(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_maintenance_plan_template(uuid, uuid), public.inspection_runs_list(uuid, integer) to authenticated;
grant execute on function public.inspection_plans_for_asset(text), public.inspection_start(text, text, text, text, uuid), public.inspection_finish(text, jsonb, text, text) to service_role;
