-- Fault and job notifications (new features brief, feature 1).
-- A manager who can work on or manage jobs at a facility sees a pop-up for each new open job (a reported fault creates one
-- automatically). Dismissing the pop-up or opening the job hides it for that person only. The job itself stays highlighted
-- in the Jobs list until someone actions it (takes it, completes it or cancels it).
-- Additive only.

create table public.job_notice_dismissals (
  user_id uuid not null,
  job_id uuid not null references public.jobs (id) on delete cascade,
  dismissed_at timestamptz not null default now(),
  primary key (user_id, job_id)
);
create index job_notice_dismissals_job on public.job_notice_dismissals (job_id);
alter table public.job_notice_dismissals enable row level security;
revoke all on public.job_notice_dismissals from public, anon, authenticated, service_role;

-- New, unactioned jobs this person has not dismissed (newest first, at most 5, from the last 7 days),
-- and the number of unactioned jobs at the facility. Empty for roles that cannot work on jobs.
create function public.my_job_notices(p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities;
  v_user uuid := (select auth.uid());
  v_manage boolean;
begin
  select * into f from public.facilities where id = p_facility;
  if f.id is null or v_user is null then return jsonb_build_object('unactioned', 0, 'notices', '[]'::jsonb); end if;
  v_manage := public._has_permission(f.org_id, f.id, 'manage_jobs');
  if not v_manage and not public._has_permission(f.org_id, f.id, 'work_jobs') then
    return jsonb_build_object('unactioned', 0, 'notices', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'unactioned', (select count(*) from public.jobs j where j.facility_id = f.id and j.status = 'open'
                     and (v_manage or j.assigned_to is null or j.assigned_to = v_user)),
    'notices', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', x.title, 'priority', x.priority,
                                          'asset_name', x.asset_name, 'short_code', x.short_code, 'created_at', x.created_at) order by x.created_at desc)
        from (select j.id, j.kind, j.title, j.priority, a.name as asset_name, a.short_code, j.created_at
                from public.jobs j join public.assets a on a.id = j.asset_id and a.facility_id = j.facility_id
               where j.facility_id = f.id and j.status = 'open' and j.created_at > now() - interval '7 days'
                 and (v_manage or j.assigned_to is null or j.assigned_to = v_user)
                 and not exists (select 1 from public.job_notice_dismissals d where d.user_id = v_user and d.job_id = j.id)
               order by j.created_at desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke all on function public.my_job_notices(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_job_notices(uuid) to authenticated;

-- Hide one pop-up for the current person (dismissed, or opened). Does not change the job.
create function public.dismiss_job_notice(p_job uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare j public.jobs; v_user uuid := (select auth.uid());
begin
  select * into j from public.jobs where id = p_job;
  if j.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_any_permission(j.org_id, j.facility_id, array['work_jobs', 'manage_jobs']);
  insert into public.job_notice_dismissals (user_id, job_id) values (v_user, j.id) on conflict do nothing;
end;
$$;
revoke all on function public.dismiss_job_notice(uuid) from public, anon, authenticated, service_role;
grant execute on function public.dismiss_job_notice(uuid) to authenticated;
