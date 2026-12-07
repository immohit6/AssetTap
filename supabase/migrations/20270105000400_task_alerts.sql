-- Stage 5, part 3: manager alerts for recurring tasks (D-069). Staff have no e-mail addresses, so alerts go to managers, through the existing outbox.
-- Opt-in per schedule, so a facility is never flooded: a heads-up if nobody has started a task by some minutes before it is due, and an alert when it is missed.
-- A missed task that is still not done after the facility's escalation time goes to owners only. Everything respects the facility's existing alerts switch,
-- is queued once per person (de-duplication key) however often the sweep runs, and never contains staff names, notes or answers.

alter table public.task_schedules
  add column remind_minutes integer check (remind_minutes is null or remind_minutes between 5 and 480),
  add column alert_missed boolean not null default false;

alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto', 'guest_access_ended',
                  'handover_reminder', 'handover_escalation', 'task_reminder', 'task_missed', 'task_escalation'));

create function public.set_task_schedule_alerts(p_id uuid, p_remind_minutes integer, p_alert_missed boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare s public.task_schedules;
begin
  select * into s from public.task_schedules where id = p_id for update;
  if s.id is null then raise exception 'Task schedule not found'; end if;
  perform public._require_any_permission(s.org_id, s.facility_id, array['manage_assets', 'manage_jobs']);
  if p_remind_minutes is not null and (p_remind_minutes < 5 or p_remind_minutes > 480) then raise exception 'The heads-up time must be between 5 minutes and 8 hours.'; end if;
  update public.task_schedules set remind_minutes = p_remind_minutes, alert_missed = coalesce(p_alert_missed, false), updated_at = now() where id = s.id;
  perform public._audit(s.org_id, s.facility_id, 'maintenance_plan_changed', s.id, 'Task alerts changed: ' || left(s.title, 80));
end;
$$;
grant execute on function public.set_task_schedule_alerts(uuid, integer, boolean) to authenticated;
revoke all on function public.set_task_schedule_alerts(uuid, integer, boolean) from public, anon;

-- Safe to run as often as you like. Only tasks that fell due in the last 24 hours are considered, so switching alerts on never sends a flood about old tasks.
create function public.task_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record; v_n integer; v_rem integer := 0; v_missed integer := 0; v_esc integer := 0;
begin
  for r in
    select o.id as occ_id, o.org_id, o.facility_id, o.due_at, o.status, o.starts_at, o.claimed_by, o.claim_expires_at, s.title, s.remind_minutes, s.alert_missed,
           f.name as facility_name, f.timezone, f.escalate_after_minutes
      from public.task_occurrences o
      join public.task_schedules s on s.id = o.schedule_id
      join public.facilities f on f.id = o.facility_id
     where f.alerts_enabled and f.archived_at is null and o.status in ('open', 'missed')
       and o.due_at > p_now - interval '24 hours' and o.starts_at <= p_now
       and (s.remind_minutes is not null or s.alert_missed)
  loop
    if r.remind_minutes is not null and r.status = 'open' and p_now < r.due_at and p_now >= r.due_at - make_interval(mins => r.remind_minutes)
       and (r.claimed_by is null or r.claim_expires_at <= p_now) then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'task_reminder', 'task-reminder:' || r.occ_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('task_title', r.title, 'facility_name', r.facility_name, 'timezone', r.timezone, 'due_at', r.due_at), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'task', false) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_rem := v_rem + v_n;
    end if;
    if r.alert_missed and p_now >= r.due_at then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'task_missed', 'task-missed:' || r.occ_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('task_title', r.title, 'facility_name', r.facility_name, 'timezone', r.timezone, 'due_at', r.due_at,
                                  'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'task', false) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_missed := v_missed + v_n;
      if p_now >= r.due_at + make_interval(mins => r.escalate_after_minutes) then
        insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
          select r.org_id, r.facility_id, 'task_escalation', 'task-escalation:' || r.occ_id, x.rcpt_user_id, x.rcpt_email,
                 jsonb_build_object('task_title', r.title, 'facility_name', r.facility_name, 'timezone', r.timezone, 'due_at', r.due_at,
                                    'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
            from public._alert_recipients(r.org_id, r.facility_id, 'task', true) x
          on conflict (dedupe_key, recipient_user_id) do nothing;
        get diagnostics v_n = row_count; v_esc := v_esc + v_n;
      end if;
    end if;
  end loop;
  return jsonb_build_object('reminders', v_rem, 'missed', v_missed, 'escalations', v_esc);
end;
$$;
revoke all on function public.task_sweep(timestamptz) from public, anon, authenticated;
grant execute on function public.task_sweep(timestamptz) to service_role;

-- Queue alerts every 15 minutes inside the database (pg_cron), next to occurrence generation. Does nothing where pg_cron is not available.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'assettap-sweep-tasks';
    perform cron.schedule('assettap-sweep-tasks', '7,22,37,52 * * * *', 'select public.task_sweep()');
  end if;
end;
$$;
