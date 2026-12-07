-- Stage 5, part 2: staff see, claim and complete recurring tasks (D-068).
-- Staff have no accounts. The place is proved by a kiosk tablet (device cookie, checked by the server) or by scanning any item's QR label in
-- the facility; the person is proved by Employee ID + PIN, using the same sign-in counters as collecting an item. Only the server (service role) calls these.
-- Claiming uses a row lock, so two people can never both take a task. A claim lapses after 2 hours so a forgotten claim never blocks the work.
-- Completing is idempotent and works for a task that has just been marked missed (it is recorded as late). History is append-only.

alter table public.task_occurrences
  add column claimed_by uuid,
  add column claimed_at timestamptz,
  add column claim_expires_at timestamptz,
  add constraint task_occurrences_claim_chk check ((claimed_by is null) = (claimed_at is null) and (claimed_by is null) = (claim_expires_at is null)),
  add foreign key (claimed_by, facility_id) references public.staff (id, facility_id);
create index task_occurrences_claimed_fk on public.task_occurrences (claimed_by, facility_id) where claimed_by is not null;

alter table public.task_events add column staff_id uuid, add foreign key (staff_id, facility_id) references public.staff (id, facility_id);
create index task_events_staff_fk on public.task_events (staff_id, facility_id) where staff_id is not null;
alter table public.task_events drop constraint task_events_kind_check;
alter table public.task_events add constraint task_events_kind_check check (kind in ('created', 'missed', 'skipped', 'claimed', 'released', 'completed'));

create table public.task_completions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  occurrence_id uuid not null unique references public.task_occurrences (id),
  staff_id uuid not null,
  template_version_id uuid references public.form_template_versions (id),
  answers jsonb not null default '{}'::jsonb check (pg_column_size(answers) <= 20000),
  note text check (note is null or char_length(note) <= 200),
  late boolean not null,
  completed_at timestamptz not null default clock_timestamp(),
  foreign key (staff_id, facility_id) references public.staff (id, facility_id),
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index task_completions_staff_fk on public.task_completions (staff_id, facility_id);
create index task_completions_facility_fk on public.task_completions (facility_id, org_id);
create index task_completions_version_fk on public.task_completions (template_version_id) where template_version_id is not null;
alter table public.task_completions enable row level security;
create policy task_completions_select on public.task_completions for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
revoke all on public.task_completions from public, anon, authenticated, service_role;
grant select on public.task_completions to authenticated;
create trigger task_completions_no_change before update or delete on public.task_completions for each row execute function public._append_only_ledger();
create trigger task_completions_no_truncate before truncate on public.task_completions for each statement execute function public._append_only_ledger();

-- Which facility is this? Exactly one proof must be given: a QR label token or an active kiosk. Null when it is not valid.
create function public._task_place(p_qr text, p_kiosk uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when (p_qr is null) = (p_kiosk is null) then null
              when p_qr is not null then (select a.facility_id from public.assets a where a.qr_token = p_qr)
              else (select k.facility_id from public.kiosks k where k.id = p_kiosk and k.revoked_at is null) end;
$$;
revoke all on function public._task_place(text, uuid) from public, anon, authenticated, service_role;

-- Before any sign-in: this facility's tasks that have started and are not finished, with the form (if any) so it can be shown. No names.
create function public.task_list_open(p_qr_token text, p_kiosk_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_fac uuid := public._task_place(p_qr_token, p_kiosk_id); v_now timestamptz := now();
begin
  if v_fac is null then return public._fail('place_invalid', 'This label or tablet is not valid. Ask a manager.'); end if;
  return jsonb_build_object('ok', true, 'tasks', coalesce((select jsonb_agg(x order by x.due_at) from (
    select o.id, s.title, o.starts_at, o.due_at, (o.due_at <= v_now) as overdue,
           (o.claimed_by is not null and o.claim_expires_at > v_now) as claimed,
           (select v.definition from public.form_template_versions v where v.template_id = s.template_id and v.status = 'published') as definition
      from public.task_occurrences o join public.task_schedules s on s.id = o.schedule_id
     where o.facility_id = v_fac and o.status in ('open', 'missed') and o.starts_at <= v_now and o.due_at > v_now - interval '12 hours'
     order by o.due_at limit 50) x), '[]'::jsonb));
end;
$$;

-- claim, release or complete, with sign-in in the same call
create function public.task_act(p_qr_token text, p_kiosk_id uuid, p_employee_ref text, p_pin_hash text, p_source_key text,
                                p_occurrence_id uuid, p_action text, p_answers jsonb default '{}'::jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_emp text := lower(btrim(coalesce(p_employee_ref, ''))); v_fac public.facilities; v_fid uuid := public._task_place(p_qr_token, p_kiosk_id);
  v_person public.people; v_staff public.staff; v_o public.task_occurrences; v_sched public.task_schedules; v_ver public.form_template_versions;
  v_source text; v_now timestamptz; v_blocked jsonb; v_err text; v_note text := nullif(left(btrim(coalesce(p_note, '')), 200), ''); v_holder text;
begin
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' or p_occurrence_id is null
     or p_action is null or p_action not in ('claim', 'release', 'complete') then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if v_fid is null then return public._fail('place_invalid', 'This label or tablet is not valid. Ask a manager.'); end if;
  select * into v_fac from public.facilities where id = v_fid;
  v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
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

  -- the row lock: everything below is one decision about one task
  select * into v_o from public.task_occurrences where id = p_occurrence_id and facility_id = v_fac.id for update;
  if v_o.id is null then return public._fail('task_unknown', 'That task could not be found.'); end if;
  select * into v_sched from public.task_schedules where id = v_o.schedule_id;

  if p_action = 'complete' and v_o.status = 'done' then
    if exists (select 1 from public.task_completions c where c.occurrence_id = v_o.id and c.staff_id = v_staff.id) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
    return public._fail('task_closed', 'Someone else has already done this task.');
  end if;
  if v_o.status in ('done', 'skipped') then return public._fail('task_closed', 'This task is already finished.'); end if;
  if p_action <> 'complete' and v_o.status <> 'open' then return public._fail('task_closed', 'This task is past its time and can no longer be claimed.'); end if;
  if v_o.starts_at > v_now then return public._fail('task_not_started', 'This task has not started yet.'); end if;

  if v_o.claimed_by is not null and v_o.claimed_by <> v_staff.id and v_o.claim_expires_at > v_now then
    select s.display_name into v_holder from public.staff s where s.id = v_o.claimed_by and s.facility_id = v_o.facility_id;
    return public._fail('task_claimed', coalesce(v_holder, 'Someone else') || ' is already doing this task.');
  end if;

  if p_action = 'claim' then
    update public.task_occurrences set claimed_by = v_staff.id, claimed_at = v_now, claim_expires_at = v_now + interval '2 hours' where id = v_o.id;
    insert into public.task_events (org_id, facility_id, occurrence_id, kind, staff_id, created_at) values (v_o.org_id, v_o.facility_id, v_o.id, 'claimed', v_staff.id, v_now);
    return jsonb_build_object('ok', true, 'claimed', true, 'expires_at', v_now + interval '2 hours');
  elsif p_action = 'release' then
    if v_o.claimed_by is distinct from v_staff.id then return public._fail('task_not_yours', 'You have not claimed this task.'); end if;
    update public.task_occurrences set claimed_by = null, claimed_at = null, claim_expires_at = null where id = v_o.id;
    insert into public.task_events (org_id, facility_id, occurrence_id, kind, staff_id, created_at) values (v_o.org_id, v_o.facility_id, v_o.id, 'released', v_staff.id, v_now);
    return jsonb_build_object('ok', true, 'released', true);
  end if;

  -- complete
  if v_sched.template_id is not null then
    select * into v_ver from public.form_template_versions where template_id = v_sched.template_id and status = 'published';
    if v_ver.id is not null then
      v_err := public._form_answers_error(v_ver.definition, coalesce(p_answers, '{}'::jsonb));
      if v_err is not null then return public._fail('answers_invalid', v_err); end if;
    end if;
  end if;
  insert into public.task_completions (org_id, facility_id, occurrence_id, staff_id, template_version_id, answers, note, late, completed_at)
    values (v_o.org_id, v_o.facility_id, v_o.id, v_staff.id, v_ver.id, case when v_ver.id is null then '{}'::jsonb else coalesce(p_answers, '{}'::jsonb) end, v_note, v_o.due_at <= v_now, v_now);
  update public.task_occurrences set status = 'done', status_changed_at = v_now where id = v_o.id;
  insert into public.task_events (org_id, facility_id, occurrence_id, kind, staff_id, detail, created_at)
    values (v_o.org_id, v_o.facility_id, v_o.id, 'completed', v_staff.id, case when v_o.due_at <= v_now then 'late' else null end, v_now);
  return jsonb_build_object('ok', true, 'completed', true, 'late', v_o.due_at <= v_now);
end;
$$;

revoke all on function public.task_list_open(text, uuid), public.task_act(text, uuid, text, text, text, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.task_list_open(text, uuid), public.task_act(text, uuid, text, text, text, uuid, text, jsonb, text) to service_role;
