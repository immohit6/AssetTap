-- Final programme Stage 4 (additive): an in-app notification centre and a visible record of the daily job.
--  * each person can read THEIR OWN queued alerts (the same ones that would be emailed, so personal opt-outs apply) and mark them read;
--  * the daily job records one summary row per run (which steps worked, how long, any error), readable by the platform owner.
alter table public.notification_outbox add column read_at timestamptz;

create function public.my_notifications(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.notification_outbox o where o.recipient_user_id = v_user and o.read_at is null and o.created_at >= now() - interval '30 days'),
    'items', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select o.id, o.kind, o.payload, o.created_at, o.read_at, f.name as facility_name
          from public.notification_outbox o join public.facilities f on f.id = o.facility_id
         where o.recipient_user_id = v_user and o.created_at >= now() - interval '30 days'
         order by o.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) x), '[]'::jsonb));
end;
$$;

create function public.my_unread_notifications() returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*)::integer from public.notification_outbox o
   where o.recipient_user_id = (select auth.uid()) and o.read_at is null and o.created_at >= now() - interval '30 days';
$$;

create function public.mark_notifications_read(p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid()); v_n integer;
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  update public.notification_outbox set read_at = now()
   where recipient_user_id = v_user and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Daily job history: append-only, one row per run.
create table public.job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job ~ '^[a-z][a-z0-9_]{1,30}$'),
  ok boolean not null,
  detail jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index job_runs_job_idx on public.job_runs (job, id desc);
alter table public.job_runs enable row level security;
revoke all on public.job_runs from public, anon, authenticated, service_role;
revoke all on sequence public.job_runs_id_seq from public, anon, authenticated, service_role;
create trigger job_runs_no_change before update or delete on public.job_runs for each row execute function public._append_only_ledger();
create trigger job_runs_no_truncate before truncate on public.job_runs for each statement execute function public._append_only_ledger();

create function public.record_job_run(p_job text, p_ok boolean, p_detail jsonb) returns void
language sql security definer set search_path = public, pg_temp
as $$ insert into public.job_runs (job, ok, detail) values (p_job, coalesce(p_ok, false), coalesce(left(p_detail::text, 4000)::jsonb, '[]'::jsonb)); $$;

create function public.platform_job_runs(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x.id desc) from (select id, job, ok, detail, created_at from public.job_runs order by id desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x), '[]'::jsonb);
end;
$$;

revoke all on function public.my_notifications(integer), public.my_unread_notifications(), public.mark_notifications_read(uuid[]),
  public.record_job_run(text, boolean, jsonb), public.platform_job_runs(integer) from public, anon, authenticated, service_role;
grant execute on function public.my_notifications(integer), public.my_unread_notifications(), public.mark_notifications_read(uuid[]), public.platform_job_runs(integer) to authenticated;
grant execute on function public.record_job_run(text, boolean, jsonb) to service_role;
