-- Stage 5, part 1: recurring tasks. Managers define a schedule (every shift, or at set times on chosen days); the system creates the
-- concrete occurrences ahead of time. Generation is repeatable: the same moment can be generated twice and nothing doubles (D-067).
-- Staff doing / claiming tasks is part 2; reminders and escalation are part 3. Shift times and daylight saving come from _shift_instances
-- and the facility time zone, so an overnight shift or a clock change never produces a duplicate or a missing occurrence.

create table public.task_schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  title text not null check (char_length(title) between 3 and 80),
  template_id uuid references public.form_templates (id),
  mode text not null check (mode in ('shift', 'time')),
  shift_name text check (shift_name is null or char_length(shift_name) between 1 and 40),
  start_time time,
  due_time time,
  days_of_week integer[] not null default '{1,2,3,4,5,6,7}'
    check (cardinality(days_of_week) between 1 and 7 and days_of_week <@ array[1,2,3,4,5,6,7]),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  check ((mode = 'shift' and shift_name is not null and start_time is null and due_time is null)
      or (mode = 'time' and shift_name is null and start_time is not null and due_time is not null and start_time <> due_time)),
  unique (id, facility_id)
);
create index task_schedules_facility_fk on public.task_schedules (facility_id, org_id);
create index task_schedules_template_fk on public.task_schedules (template_id) where template_id is not null;
alter table public.task_schedules enable row level security;
create policy task_schedules_select on public.task_schedules for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
revoke all on public.task_schedules from public, anon, authenticated, service_role;
grant select on public.task_schedules to authenticated;

create table public.task_occurrences (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  schedule_id uuid not null,
  occurrence_key text not null check (char_length(occurrence_key) between 5 and 80),
  starts_at timestamptz not null,
  due_at timestamptz not null check (due_at > starts_at),
  status text not null default 'open' check (status in ('open', 'done', 'skipped', 'missed')),
  status_changed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (schedule_id, facility_id) references public.task_schedules (id, facility_id),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  unique (schedule_id, occurrence_key)
);
create index task_occurrences_facility_fk on public.task_occurrences (facility_id, org_id);
create index task_occurrences_schedule_fk on public.task_occurrences (schedule_id, facility_id);
create index task_occurrences_open_idx on public.task_occurrences (facility_id, due_at) where status = 'open';
alter table public.task_occurrences enable row level security;
create policy task_occurrences_select on public.task_occurrences for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
revoke all on public.task_occurrences from public, anon, authenticated, service_role;
grant select on public.task_occurrences to authenticated;

-- What happened to each occurrence. Append-only like every other ledger.
create table public.task_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  occurrence_id uuid not null references public.task_occurrences (id),
  kind text not null check (kind in ('created', 'missed', 'skipped')),
  detail text check (detail is null or char_length(detail) <= 200),
  actor_user uuid,
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index task_events_occurrence_fk on public.task_events (occurrence_id, created_at);
create index task_events_facility_fk on public.task_events (facility_id, org_id);
alter table public.task_events enable row level security;
create policy task_events_select on public.task_events for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
revoke all on public.task_events from public, anon, authenticated, service_role;
grant select on public.task_events to authenticated;
create trigger task_events_no_change before update or delete on public.task_events for each row execute function public._append_only_ledger();
create trigger task_events_no_truncate before truncate on public.task_events for each statement execute function public._append_only_ledger();

-- ------------------------------------------------------------------ manager functions
create function public._validate_task_schedule(p_facility uuid, p_template uuid, p_mode text, p_shift text, p_start time, p_due time, p_days integer[]) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare t public.form_templates;
begin
  if p_mode = 'shift' then
    if p_shift is null or not exists (select 1 from public.shifts s where s.facility_id = p_facility and s.name = p_shift) then raise exception 'Choose one of this facility''s shifts.'; end if;
    if p_start is not null or p_due is not null then raise exception 'A shift task takes its times from the shift.'; end if;
  elsif p_mode = 'time' then
    if p_start is null or p_due is null or p_start = p_due then raise exception 'Give a start time and a different due time.'; end if;
    if p_shift is not null then raise exception 'A timed task does not use a shift.'; end if;
  else raise exception 'Choose how often the task repeats.'; end if;
  if p_days is null or cardinality(p_days) < 1 or not (p_days <@ array[1,2,3,4,5,6,7]) then raise exception 'Choose at least one day of the week.'; end if;
  if p_template is not null then
    if not public._facility_has_feature(p_facility, 'form_templates') then raise exception 'Templates are not part of this facility''s plan.'; end if;
    select * into t from public.form_templates where id = p_template;
    if t.id is null or t.kind <> 'task' or t.archived_at is not null or (t.org_id is not null and t.facility_id <> p_facility) then raise exception 'Choose a task template for this facility.'; end if;
    if not exists (select 1 from public.form_template_versions v where v.template_id = t.id and v.status = 'published') then raise exception 'That template has no published version yet.'; end if;
  end if;
end;
$$;
revoke all on function public._validate_task_schedule(uuid, uuid, text, text, time, time, integer[]) from public, anon, authenticated, service_role;

create function public.create_task_schedule(p_facility_id uuid, p_title text, p_template uuid, p_mode text, p_shift_name text, p_start time, p_due time, p_days integer[]) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_org uuid; v_id uuid; v_title text := btrim(coalesce(p_title, ''));
begin
  select org_id into v_org from public.facilities where id = p_facility_id;
  if v_org is null then raise exception 'Facility not found'; end if;
  perform public._require_any_permission(v_org, p_facility_id, array['manage_assets', 'manage_jobs']);
  if char_length(v_title) < 3 or char_length(v_title) > 80 then raise exception 'Give the task a name of 3 to 80 characters.'; end if;
  if (select count(*) from public.task_schedules where facility_id = p_facility_id and active) >= 50 then raise exception 'A facility can have up to 50 active task schedules.'; end if;
  perform public._validate_task_schedule(p_facility_id, p_template, p_mode, p_shift_name, p_start, p_due, p_days);
  insert into public.task_schedules (org_id, facility_id, title, template_id, mode, shift_name, start_time, due_time, days_of_week, created_by)
    values (v_org, p_facility_id, v_title, p_template, p_mode, p_shift_name, p_start, p_due, (select array_agg(distinct d order by d) from unnest(p_days) d), auth.uid())
    returning id into v_id;
  perform public._audit(v_org, p_facility_id, 'maintenance_plan_changed', v_id, 'Task schedule added: ' || left(v_title, 80));
  return v_id;
end;
$$;

create function public.update_task_schedule(p_id uuid, p_title text, p_template uuid, p_shift_name text, p_start time, p_due time, p_days integer[]) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare s public.task_schedules; v_title text := btrim(coalesce(p_title, ''));
begin
  select * into s from public.task_schedules where id = p_id for update;
  if s.id is null then raise exception 'Task schedule not found'; end if;
  perform public._require_any_permission(s.org_id, s.facility_id, array['manage_assets', 'manage_jobs']);
  if char_length(v_title) < 3 or char_length(v_title) > 80 then raise exception 'Give the task a name of 3 to 80 characters.'; end if;
  perform public._validate_task_schedule(s.facility_id, p_template, s.mode, p_shift_name, p_start, p_due, p_days);
  update public.task_schedules set title = v_title, template_id = p_template, shift_name = p_shift_name, start_time = p_start, due_time = p_due,
         days_of_week = (select array_agg(distinct d order by d) from unnest(p_days) d), updated_at = now()
   where id = s.id;
  perform public._audit(s.org_id, s.facility_id, 'maintenance_plan_changed', s.id, 'Task schedule changed: ' || left(v_title, 80));
end;
$$;

create function public.set_task_schedule_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare s public.task_schedules;
begin
  select * into s from public.task_schedules where id = p_id for update;
  if s.id is null then raise exception 'Task schedule not found'; end if;
  perform public._require_any_permission(s.org_id, s.facility_id, array['manage_assets', 'manage_jobs']);
  if p_active and not s.active and (select count(*) from public.task_schedules where facility_id = s.facility_id and active) >= 50 then
    raise exception 'A facility can have up to 50 active task schedules.';
  end if;
  update public.task_schedules set active = coalesce(p_active, false), updated_at = now() where id = s.id;
  perform public._audit(s.org_id, s.facility_id, 'maintenance_plan_changed', s.id, 'Task schedule ' || case when p_active then 'resumed' else 'paused' end || ': ' || left(s.title, 80));
end;
$$;

-- A manager skips one occurrence (for example the unit is closed) and says why. Only an open occurrence can be skipped, once.
create function public.skip_task_occurrence(p_occurrence_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare o public.task_occurrences; v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into o from public.task_occurrences where id = p_occurrence_id for update;
  if o.id is null then raise exception 'Task not found'; end if;
  perform public._require_any_permission(o.org_id, o.facility_id, array['manage_assets', 'manage_jobs']);
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then raise exception 'Say why in 3 to 200 characters.'; end if;
  if o.status <> 'open' then raise exception 'That task is no longer open.'; end if;
  update public.task_occurrences set status = 'skipped', status_changed_at = now() where id = o.id;
  insert into public.task_events (org_id, facility_id, occurrence_id, kind, detail, actor_user) values (o.org_id, o.facility_id, o.id, 'skipped', v_reason, auth.uid());
  perform public._audit(o.org_id, o.facility_id, 'maintenance_plan_changed', o.schedule_id, 'Task skipped: ' || left(v_reason, 120));
end;
$$;

grant execute on function public.create_task_schedule(uuid, text, uuid, text, text, time, time, integer[]),
                          public.update_task_schedule(uuid, text, uuid, text, time, time, integer[]),
                          public.set_task_schedule_active(uuid, boolean),
                          public.skip_task_occurrence(uuid, text) to authenticated;
revoke all on function public.create_task_schedule(uuid, text, uuid, text, text, time, time, integer[]),
                       public.update_task_schedule(uuid, text, uuid, text, time, time, integer[]),
                       public.set_task_schedule_active(uuid, boolean),
                       public.skip_task_occurrence(uuid, text) from public, anon;

-- ------------------------------------------------------------------ generation (scheduler / service role only)
-- Creates the occurrences that start within the next 12 hours (and any overnight one still running), and marks open ones past their due time
-- as missed. Safe to run as often as you like: a second run creates nothing new. Nothing is created for a time before the schedule existed.
create function public.generate_task_occurrences(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_created integer; v_missed integer;
begin
  with cand as (
    select s.org_id, s.facility_id, s.id as schedule_id, s.created_at as sched_created,
           case when s.mode = 'shift' then 'shift:' || s.shift_name || ':' || to_char((i.starts_at at time zone f.timezone)::date, 'YYYY-MM-DD')
                else 'time:' || to_char(d.day, 'YYYY-MM-DD') end as okey,
           case when s.mode = 'shift' then i.starts_at else (d.day + s.start_time) at time zone f.timezone end as starts_at,
           case when s.mode = 'shift' then i.ends_at
                else ((d.day + case when s.due_time <= s.start_time then 1 else 0 end) + s.due_time) at time zone f.timezone end as due_at,
           case when s.mode = 'shift' then extract(isodow from (i.starts_at at time zone f.timezone)::date)::int else extract(isodow from d.day)::int end as dow,
           s.days_of_week
      from public.task_schedules s
      join public.facilities f on f.id = s.facility_id
      left join lateral public._shift_instances(s.facility_id, p_now) i on s.mode = 'shift' and i.name = s.shift_name
      left join lateral (select ((p_now at time zone f.timezone)::date + o) as day from generate_series(-1, 1) o) d on s.mode = 'time'
     where s.active and ((s.mode = 'shift' and i.name is not null) or (s.mode = 'time' and d.day is not null))
  ), ins as (
    insert into public.task_occurrences (org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at)
    select c.org_id, c.facility_id, c.schedule_id, c.okey, c.starts_at, c.due_at from cand c
     where c.dow = any (c.days_of_week) and c.starts_at <= p_now + interval '12 hours' and c.due_at > p_now and c.due_at > c.sched_created
    on conflict (schedule_id, occurrence_key) do nothing
    returning id, org_id, facility_id
  ), ev as (
    insert into public.task_events (org_id, facility_id, occurrence_id, kind) select org_id, facility_id, id, 'created' from ins returning 1
  )
  select count(*) into v_created from ins;

  with m as (
    update public.task_occurrences set status = 'missed', status_changed_at = p_now
     where status = 'open' and due_at <= p_now
    returning id, org_id, facility_id
  ), ev as (
    insert into public.task_events (org_id, facility_id, occurrence_id, kind) select org_id, facility_id, id, 'missed' from m returning 1
  )
  select count(*) into v_missed from m;
  return jsonb_build_object('created', v_created, 'missed', v_missed);
end;
$$;
revoke all on function public.generate_task_occurrences(timestamptz) from public, anon, authenticated;
grant execute on function public.generate_task_occurrences(timestamptz) to service_role;
