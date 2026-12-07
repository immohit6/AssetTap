-- Stage 7, part 1: one read-only operations report per facility and date range (D-072): inspections (staff runs and manager records), recurring tasks,
-- quarantine and jobs, in one call. View permission only, the facility's own data only, and no per-person figures: it counts things, it does not rank people.
-- Dates are a half-open range [p_from, p_to). Tasks are counted by the time they were due, inspections and records by when they finished.

create function public.operations_report(p_facility_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare f public.facilities; v_insp jsonb; v_tasks jsonb; v_hold jsonb; v_jobs jsonb;
begin
  select * into f from public.facilities where id = p_facility_id;
  if f.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(f.org_id, f.id, 'view');
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then raise exception 'Choose a date range of up to 400 days'; end if;

  select jsonb_build_object(
    'runs', count(*), 'passed', count(*) filter (where r.outcome = 'pass'), 'failed', count(*) filter (where r.outcome = 'fail'),
    'avg_seconds', coalesce(round(avg(r.duration_seconds)), 0),
    'flagged_runs', count(*) filter (where exists (select 1 from public.inspection_flags fl where fl.run_id = r.id)),
    'verified', count(*) filter (where exists (select 1 from public.inspection_verifications v where v.run_id = r.id and v.decision = 'verified')),
    'not_accepted', count(*) filter (where exists (select 1 from public.inspection_verifications v where v.run_id = r.id and v.decision = 'not_accepted')),
    'manager_records', (select count(*) from public.maintenance_records m where m.facility_id = f.id and m.done_by is not null and m.done_at >= p_from and m.done_at < p_to),
    'by_plan', coalesce((select jsonb_agg(x order by x.runs desc, x.title) from (
        select mp.title, mp.plan_type, count(*) as runs, count(*) filter (where r2.outcome = 'pass') as passed, count(*) filter (where r2.outcome = 'fail') as failed
          from public.inspection_runs r2 join public.maintenance_plans mp on mp.id = r2.plan_id
         where r2.facility_id = f.id and r2.finished_at >= p_from and r2.finished_at < p_to group by mp.title, mp.plan_type) x), '[]'::jsonb))
    into v_insp
    from public.inspection_runs r where r.facility_id = f.id and r.finished_at >= p_from and r.finished_at < p_to;

  select jsonb_build_object(
    'total', count(*), 'done', count(*) filter (where o.status = 'done'),
    'done_late', count(*) filter (where o.status = 'done' and c.late), 'missed', count(*) filter (where o.status = 'missed'),
    'skipped', count(*) filter (where o.status = 'skipped'), 'open', count(*) filter (where o.status = 'open'),
    'by_schedule', coalesce((select jsonb_agg(x order by x.total desc, x.title) from (
        select s.title, count(*) as total, count(*) filter (where o2.status = 'done') as done, count(*) filter (where o2.status = 'done' and c2.late) as done_late,
               count(*) filter (where o2.status = 'missed') as missed, count(*) filter (where o2.status = 'skipped') as skipped
          from public.task_occurrences o2 join public.task_schedules s on s.id = o2.schedule_id
          left join public.task_completions c2 on c2.occurrence_id = o2.id
         where o2.facility_id = f.id and o2.due_at >= p_from and o2.due_at < p_to group by s.title) x), '[]'::jsonb))
    into v_tasks
    from public.task_occurrences o left join public.task_completions c on c.occurrence_id = o.id
   where o.facility_id = f.id and o.due_at >= p_from and o.due_at < p_to;

  select jsonb_build_object(
    'placed', count(*) filter (where h.placed_at >= p_from and h.placed_at < p_to),
    'released', count(*) filter (where h.released_at >= p_from and h.released_at < p_to),
    'open_now', count(*) filter (where h.status = 'open'),
    'minor', count(*) filter (where h.placed_at >= p_from and h.placed_at < p_to and h.severity = 'minor'),
    'major', count(*) filter (where h.placed_at >= p_from and h.placed_at < p_to and h.severity = 'major'),
    'safety', count(*) filter (where h.placed_at >= p_from and h.placed_at < p_to and h.severity = 'safety'),
    'avg_hours_held', coalesce(round((avg(extract(epoch from (h.released_at - h.placed_at)) / 3600) filter (where h.released_at >= p_from and h.released_at < p_to))::numeric, 1), 0))
    into v_hold from public.asset_holds h where h.facility_id = f.id;

  select jsonb_build_object(
    'opened', count(*) filter (where j.created_at >= p_from and j.created_at < p_to),
    'done', count(*) filter (where j.status = 'done' and j.completed_at >= p_from and j.completed_at < p_to),
    'open_now', count(*) filter (where j.status in ('open', 'received')))
    into v_jobs from public.jobs j where j.facility_id = f.id;

  return jsonb_build_object('timezone', f.timezone, 'inspections', v_insp, 'tasks', v_tasks, 'quarantine', v_hold, 'jobs', v_jobs);
end;
$$;
grant execute on function public.operations_report(uuid, timestamptz, timestamptz) to authenticated;
revoke all on function public.operations_report(uuid, timestamptz, timestamptz) from public, anon;
