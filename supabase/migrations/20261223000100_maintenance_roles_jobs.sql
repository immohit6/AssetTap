-- Maintenance roles and jobs (additive).
-- New roles (facility-scoped like facility_manager/viewer; they only reach facilities they were granted):
--   maintenance_technician  receives and completes jobs. Sees jobs, the item name and code and the item's repair history. Nothing about staff, PINs, tablets, shifts, billing or the audit log.
--   maintenance_coordinator everything a technician can, plus creates, assigns and cancels jobs and manages inspection plans.
--   auditor                 read-only: board, history, inspection records, audit log, reports. Cannot change anything.
-- Jobs: one piece of work on one item (repair / inspection / other). Faults and due inspections raise jobs automatically.
-- Every job event goes in an append-only ledger. Technicians reach jobs only through the functions below, never the tables.

alter table public.memberships drop constraint memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role in ('owner', 'org_admin', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor'));
alter table public.role_permissions drop constraint if exists role_permissions_role_check;
alter table public.role_permissions add constraint role_permissions_role_check
  check (role in ('owner', 'org_admin', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor'));

insert into public.role_permissions (role, permission) values
  ('owner', 'work_jobs'), ('owner', 'manage_jobs'),
  ('org_admin', 'work_jobs'), ('org_admin', 'manage_jobs'),
  ('facility_manager', 'work_jobs'), ('facility_manager', 'manage_jobs'),
  ('maintenance_coordinator', 'work_jobs'), ('maintenance_coordinator', 'manage_jobs'),
  ('maintenance_technician', 'work_jobs'),
  ('auditor', 'view'), ('auditor', 'view_audit');

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived',
  'job_created', 'job_assigned', 'job_cancelled'));

-- Facility-scoped roles now include the three new ones.
create or replace function public.facilities_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.facility_id from public.facility_grants g
    join public.memberships m on m.user_id = g.user_id and m.org_id = g.org_id
    join public.role_permissions rp on rp.role = m.role and rp.permission = p_permission
   where g.user_id = (select auth.uid())
     and m.role in ('facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor') and public._mfa_ok();
$$;

create or replace function public.set_member_role(p_org uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_caller uuid := (select auth.uid());
  v_caller_role text;
  v_old text;
begin
  perform public._require_permission(p_org, null, 'manage_members');
  if p_role is null or p_role not in ('owner', 'org_admin', 'facility_manager', 'viewer', 'maintenance_technician', 'maintenance_coordinator', 'auditor') then raise exception 'Unknown role'; end if;
  if p_user = v_caller then raise exception 'You can''t change your own role'; end if;
  select role into v_caller_role from public.memberships where user_id = v_caller and org_id = p_org;
  select role into v_old from public.memberships where user_id = p_user and org_id = p_org for update;
  if v_old is null then raise exception 'That person is not a member of this organisation'; end if;
  if (p_role in ('owner', 'org_admin') or v_old in ('owner', 'org_admin')) and v_caller_role <> 'owner' then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  update public.memberships set role = p_role where user_id = p_user and org_id = p_org;
  perform public._audit(p_org, null, 'member_role_changed', p_user, v_old || ' to ' || p_role);
end;
$$;

-- Non-raising permission test, an any-of test, and "could this other user work jobs at this facility".
create function public._has_permission(p_org uuid, p_facility uuid, p_permission text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, p_facility, p_permission);
  return true;
exception when insufficient_privilege then
  return false;
end;
$$;

create function public._require_any_permission(p_org uuid, p_facility uuid, p_permissions text[]) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p text;
begin
  foreach p in array p_permissions loop
    if public._has_permission(p_org, p_facility, p) then return; end if;
  end loop;
  raise exception 'Not authorised' using errcode = '42501';
end;
$$;

create function public._user_can_work_jobs(p_user uuid, p_org uuid, p_facility uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.memberships m
      join public.role_permissions rp on rp.role = m.role and rp.permission = 'work_jobs'
     where m.user_id = p_user and m.org_id = p_org
       and (m.role in ('owner', 'org_admin') or exists (
             select 1 from public.facility_grants g where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility)));
$$;

-- ------------------------------------------------------------------ tables
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  asset_id uuid not null,
  kind text not null check (kind in ('repair', 'inspection', 'other')),
  title text not null check (char_length(title) between 1 and 80 and title !~ '[[:cntrl:]]'),
  detail text check (detail is null or char_length(detail) <= 200),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  status text not null default 'open' check (status in ('open', 'received', 'done', 'cancelled')),
  plan_id uuid references public.maintenance_plans (id),
  source_event_id uuid,
  created_by uuid,
  assigned_to uuid,
  created_at timestamptz not null default now(),
  received_at timestamptz,
  completed_at timestamptz,
  completed_by uuid,
  completion_note text check (completion_note is null or char_length(completion_note) <= 200),
  foreign key (asset_id, facility_id) references public.assets (id, facility_id),
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index jobs_asset_fk on public.jobs (asset_id, facility_id);
create index jobs_facility_fk on public.jobs (facility_id, org_id, status);
create index jobs_plan_fk on public.jobs (plan_id);
-- One open repair job per item, and one open job per inspection plan: replays and sweeps can never double up.
create unique index jobs_one_open_repair on public.jobs (asset_id) where kind = 'repair' and status in ('open', 'received');
create unique index jobs_one_open_inspection on public.jobs (plan_id) where kind = 'inspection' and status in ('open', 'received');

create table public.job_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.jobs (id),
  org_id uuid not null,
  facility_id uuid not null,
  actor_user_id uuid,
  type text not null check (type in ('created', 'assigned', 'received', 'completed', 'cancelled')),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  foreign key (facility_id, org_id) references public.facilities (id, org_id)
);
create index job_events_job_fk on public.job_events (job_id);
create index job_events_facility_fk on public.job_events (facility_id, org_id);

alter table public.jobs enable row level security;
alter table public.job_events enable row level security;
create policy jobs_select on public.jobs for select to authenticated using (
  org_id in (select public.orgs_with_permission('view')) or org_id in (select public.orgs_with_permission('manage_jobs'))
  or facility_id in (select public.facilities_with_permission('view')) or facility_id in (select public.facilities_with_permission('manage_jobs')));
create policy job_events_select on public.job_events for select to authenticated using (
  org_id in (select public.orgs_with_permission('view')) or org_id in (select public.orgs_with_permission('manage_jobs'))
  or facility_id in (select public.facilities_with_permission('view')) or facility_id in (select public.facilities_with_permission('manage_jobs')));
revoke all on public.jobs, public.job_events from public, anon, authenticated, service_role;
grant select on public.jobs, public.job_events to authenticated;
revoke all on sequence public.job_events_id_seq from public, anon, authenticated, service_role;

-- A technician has no general read access. These policies only let the facility row (so the app can open) and,
-- for coordinators, the items and inspection plans they manage, be read.
create policy facilities_select_jobs on public.facilities for select to authenticated
  using (id in (select public.facilities_with_permission('work_jobs')));
create policy assets_select_coordinator on public.assets for select to authenticated
  using (facility_id in (select public.facilities_with_permission('manage_jobs')));
create policy maintenance_plans_select_coordinator on public.maintenance_plans for select to authenticated
  using (facility_id in (select public.facilities_with_permission('manage_jobs')));
create policy maintenance_records_select_coordinator on public.maintenance_records for select to authenticated
  using (facility_id in (select public.facilities_with_permission('manage_jobs')));

create function public.job_events_immutable() returns trigger language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  raise exception 'job_events is append-only' using errcode = '42501';
end;
$$;
create trigger job_events_no_change before update or delete on public.job_events for each row execute function public.job_events_immutable();
create trigger job_events_no_truncate before truncate on public.job_events for each statement execute function public.job_events_immutable();

create function public._job_event(p_job uuid, p_org uuid, p_facility uuid, p_type text, p_note text) returns void
language sql set search_path = public, pg_temp
as $$
  insert into public.job_events (job_id, org_id, facility_id, actor_user_id, type, note)
  values (p_job, p_org, p_facility, (select auth.uid()), p_type, nullif(left(trim(coalesce(p_note, '')), 200), ''));
$$;

-- ------------------------------------------- jobs raised and closed by what happens to items
create function public._jobs_from_events() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid; v_name text;
begin
  if new.type = 'fault_reported' then
    select name into v_name from public.assets where id = new.asset_id;
    insert into public.jobs (org_id, facility_id, asset_id, kind, title, detail, priority, source_event_id)
      values (new.org_id, new.facility_id, new.asset_id, 'repair', left('Repair: ' || coalesce(v_name, 'item'), 80), left(new.note, 200), 'normal', new.id)
      on conflict (asset_id) where kind = 'repair' and status in ('open', 'received') do nothing
      returning id into v_id;
    if v_id is not null then
      insert into public.job_events (job_id, org_id, facility_id, actor_user_id, type, note) values (v_id, new.org_id, new.facility_id, null, 'created', 'Fault reported');
    end if;
  elsif new.type = 'fault_resolved' then
    for v_id in
      update public.jobs set status = 'done', completed_at = now(), completed_by = new.actor_user_id, completion_note = 'Fault marked resolved'
       where asset_id = new.asset_id and kind = 'repair' and status in ('open', 'received') returning id
    loop
      insert into public.job_events (job_id, org_id, facility_id, actor_user_id, type, note) values (v_id, new.org_id, new.facility_id, new.actor_user_id, 'completed', 'Fault marked resolved');
    end loop;
  end if;
  return null;
end;
$$;
create trigger asset_events_jobs after insert on public.asset_events for each row execute function public._jobs_from_events();

-- Retiring an item (including a move or an archived facility) cancels its open jobs.
create function public._jobs_on_retire() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  for v_id in
    update public.jobs set status = 'cancelled', completed_at = now(), completion_note = 'Item retired'
     where asset_id = new.id and status in ('open', 'received') returning id
  loop
    insert into public.job_events (job_id, org_id, facility_id, actor_user_id, type, note) values (v_id, new.org_id, new.facility_id, null, 'cancelled', 'Item retired');
  end loop;
  return null;
end;
$$;
create trigger assets_retired_jobs after update of status on public.assets
  for each row when (new.status = 'retired' and old.status <> 'retired') execute function public._jobs_on_retire();

-- ------------------------------------------------------------------ job functions
create function public.create_job(p_asset_id uuid, p_kind text, p_title text, p_detail text default null,
                                  p_priority text default 'normal', p_assignee uuid default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_asset public.assets;
  v_title text := trim(coalesce(p_title, ''));
  v_detail text := nullif(left(trim(coalesce(p_detail, '')), 200), '');
  v_id uuid;
begin
  select * into v_asset from public.assets where id = p_asset_id;
  if v_asset.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_asset.org_id, v_asset.facility_id, 'manage_jobs');
  if p_kind is null or p_kind not in ('repair', 'other') then raise exception 'Choose repair or other'; end if;
  if p_priority is null or p_priority not in ('low', 'normal', 'urgent') then raise exception 'Choose a priority'; end if;
  if char_length(v_title) not between 1 and 80 or v_title ~ '[[:cntrl:]]' then raise exception 'Give the job a name of up to 80 characters'; end if;
  if v_asset.status = 'retired' then raise exception 'Retired items cannot have jobs'; end if;
  if p_assignee is not null and not public._user_can_work_jobs(p_assignee, v_asset.org_id, v_asset.facility_id) then
    raise exception 'That person cannot take jobs at this facility';
  end if;
  begin
    insert into public.jobs (org_id, facility_id, asset_id, kind, title, detail, priority, created_by, assigned_to)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, p_kind, v_title, v_detail, p_priority, (select auth.uid()), p_assignee)
      returning id into v_id;
  exception when unique_violation then
    raise exception 'This item already has an open repair job';
  end;
  perform public._job_event(v_id, v_asset.org_id, v_asset.facility_id, 'created', null);
  if p_assignee is not null then perform public._job_event(v_id, v_asset.org_id, v_asset.facility_id, 'assigned', null); end if;
  perform public._audit(v_asset.org_id, v_asset.facility_id, 'job_created', v_id, left(v_title, 80));
  return v_id;
end;
$$;

create function public.receive_job(p_job_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare j public.jobs; v_user uuid := (select auth.uid());
begin
  select * into j from public.jobs where id = p_job_id;
  if j.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(j.org_id, j.facility_id, 'work_jobs');
  select * into j from public.jobs where id = p_job_id for update;
  if j.status = 'received' and j.assigned_to = v_user then return; end if;
  if j.status <> 'open' then raise exception 'This job is no longer open'; end if;
  if j.assigned_to is not null and j.assigned_to <> v_user and not public._has_permission(j.org_id, j.facility_id, 'manage_jobs') then
    raise exception 'This job is assigned to someone else';
  end if;
  update public.jobs set status = 'received', assigned_to = v_user, received_at = now() where id = j.id;
  perform public._job_event(j.id, j.org_id, j.facility_id, 'received', null);
end;
$$;

create function public.assign_job(p_job_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job_id;
  if j.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(j.org_id, j.facility_id, 'manage_jobs');
  select * into j from public.jobs where id = p_job_id for update;
  if j.status not in ('open', 'received') then raise exception 'This job is no longer open'; end if;
  if p_user is null or not public._user_can_work_jobs(p_user, j.org_id, j.facility_id) then
    raise exception 'That person cannot take jobs at this facility';
  end if;
  update public.jobs set assigned_to = p_user, status = 'open', received_at = null where id = j.id;
  perform public._job_event(j.id, j.org_id, j.facility_id, 'assigned', null);
  perform public._audit(j.org_id, j.facility_id, 'job_assigned', j.id, left(j.title, 80));
end;
$$;

create function public.cancel_job(p_job_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare j public.jobs; v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
begin
  select * into j from public.jobs where id = p_job_id;
  if j.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(j.org_id, j.facility_id, 'manage_jobs');
  select * into j from public.jobs where id = p_job_id for update;
  if j.status not in ('open', 'received') then raise exception 'This job is no longer open'; end if;
  update public.jobs set status = 'cancelled', completed_at = now(), completed_by = (select auth.uid()), completion_note = v_note where id = j.id;
  perform public._job_event(j.id, j.org_id, j.facility_id, 'cancelled', v_note);
  perform public._audit(j.org_id, j.facility_id, 'job_cancelled', j.id, left(j.title, 80));
end;
$$;

-- Finish a job. A repair clears the fault (the item is usable again); an inspection job records the inspection.
create function public.complete_job(p_job_id uuid, p_note text default null, p_result text default 'pass', p_ticks jsonb default '[]'::jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  j public.jobs;
  v_asset public.assets;
  v_user uuid := (select auth.uid());
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
begin
  select * into j from public.jobs where id = p_job_id;
  if j.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(j.org_id, j.facility_id, 'work_jobs');
  select * into j from public.jobs where id = p_job_id for update;
  if j.status not in ('open', 'received') then raise exception 'This job is already finished'; end if;
  if j.assigned_to is not null and j.assigned_to <> v_user and not public._has_permission(j.org_id, j.facility_id, 'manage_jobs') then
    raise exception 'This job is assigned to someone else';
  end if;
  if j.kind = 'inspection' and (j.plan_id is null or p_result is null or p_result not in ('pass', 'fail')) then
    raise exception 'Choose pass or fail';
  end if;
  -- Close the job first so the fault-resolved trigger below finds nothing left to close.
  update public.jobs set status = 'done', assigned_to = coalesce(assigned_to, v_user), completed_at = now(), completed_by = v_user, completion_note = v_note where id = j.id;
  perform public._job_event(j.id, j.org_id, j.facility_id, 'completed', v_note);
  if j.kind = 'repair' then
    select * into v_asset from public.assets where id = j.asset_id for update;
    if v_asset.status = 'faulty' then
      update public.assets set status = 'available', updated_at = now() where id = v_asset.id;
      insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'fault_resolved', coalesce(v_note, 'Repaired'));
    end if;
  elsif j.kind = 'inspection' then
    perform public.record_inspection(j.plan_id, p_result, coalesce(p_ticks, '[]'::jsonb), v_note);
  end if;
end;
$$;

-- For a daily job (service role): every active inspection plan that is due gets one open job.
create function public.sweep_jobs(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v integer;
begin
  with ins as (
    insert into public.jobs (org_id, facility_id, asset_id, kind, title, detail, priority, plan_id)
      select p.org_id, p.facility_id, p.asset_id, 'inspection', left(p.title, 80), 'Inspection due', 'normal', p.id
        from public.maintenance_plans p
        join public.assets a on a.id = p.asset_id and a.status <> 'retired'
        join public.facilities f on f.id = p.facility_id and f.archived_at is null
       where p.active and p.next_due_at <= p_now
      on conflict (plan_id) where kind = 'inspection' and status in ('open', 'received') do nothing
      returning id, org_id, facility_id),
  ev as (
    insert into public.job_events (job_id, org_id, facility_id, actor_user_id, type, note)
      select id, org_id, facility_id, null, 'created', 'Inspection due' from ins returning 1)
  select count(*) into v from ins;
  return v;
end;
$$;

-- Lists for the screens. Technicians get jobs only; only managers see who a job is assigned to by name.
create function public.list_jobs(p_facility_id uuid, p_scope text default 'active') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare f public.facilities; v_manage boolean; v_user uuid := (select auth.uid());
begin
  select * into f from public.facilities where id = p_facility_id;
  if f.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_any_permission(f.org_id, f.id, array['view', 'work_jobs', 'manage_jobs']);
  v_manage := public._has_permission(f.org_id, f.id, 'manage_jobs');
  return coalesce((
    select jsonb_agg(r.row order by r.sort_a, r.sort_b) from (
      select jsonb_build_object(
          'id', j.id, 'kind', j.kind, 'title', j.title, 'detail', j.detail, 'priority', j.priority, 'status', j.status,
          'created_at', j.created_at, 'received_at', j.received_at, 'completed_at', j.completed_at, 'completion_note', j.completion_note,
          'asset_id', a.id, 'asset_name', a.name, 'short_code', a.short_code, 'asset_status', a.status,
          'assigned', j.assigned_to is not null, 'assigned_to_me', j.assigned_to = v_user,
          'assigned_label', case when v_manage then (select u.email from auth.users u where u.id = j.assigned_to) end) as row,
        case when p_scope = 'active' then case j.priority when 'urgent' then 0 when 'normal' then 1 else 2 end else 0 end as sort_a,
        case when p_scope = 'active' then extract(epoch from j.created_at) else -extract(epoch from coalesce(j.completed_at, j.created_at)) end as sort_b
      from public.jobs j join public.assets a on a.id = j.asset_id and a.facility_id = j.facility_id
     where j.facility_id = f.id
       and ((p_scope = 'active' and j.status in ('open', 'received')) or (p_scope <> 'active' and j.status in ('done', 'cancelled')))
     limit 200) r), '[]'::jsonb);
end;
$$;

create function public.job_assignees(p_facility_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare f public.facilities;
begin
  select * into f from public.facilities where id = p_facility_id;
  if f.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(f.org_id, f.id, 'manage_jobs');
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'label', u.email, 'role', m.role) order by u.email)
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.org_id = f.org_id and public._user_can_work_jobs(m.user_id, f.org_id, f.id)), '[]'::jsonb);
end;
$$;

create function public.job_detail(p_job_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare j public.jobs; a public.assets; p public.maintenance_plans; v_user uuid := (select auth.uid());
begin
  select * into j from public.jobs where id = p_job_id;
  if j.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_any_permission(j.org_id, j.facility_id, array['view', 'work_jobs', 'manage_jobs']);
  select * into a from public.assets where id = j.asset_id;
  if j.plan_id is not null then select * into p from public.maintenance_plans where id = j.plan_id; end if;
  return jsonb_build_object(
    'job', jsonb_build_object('id', j.id, 'kind', j.kind, 'title', j.title, 'detail', j.detail, 'priority', j.priority, 'status', j.status,
      'created_at', j.created_at, 'received_at', j.received_at, 'completed_at', j.completed_at, 'completion_note', j.completion_note,
      'assigned', j.assigned_to is not null, 'assigned_to_me', j.assigned_to = v_user),
    'asset', jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category, 'short_code', a.short_code, 'status', a.status),
    'plan', case when p.id is not null then jsonb_build_object('title', p.title, 'checklist', p.checklist) end,
    'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.type, 'note', e.note, 'created_at', e.created_at, 'mine', e.actor_user_id = v_user) order by e.id)
                          from public.job_events e where e.job_id = j.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(h.row order by h.at desc) from (
                  select jsonb_build_object('type', e.type, 'note', e.note, 'created_at', e.created_at) as row, e.created_at as at
                    from public.asset_events e
                   where e.asset_id = a.id and e.type in ('fault_reported', 'fault_resolved', 'inspection_passed', 'inspection_failed')
                   order by e.created_at desc limit 20) h), '[]'::jsonb));
end;
$$;

revoke all on function
  public._has_permission(uuid, uuid, text), public._require_any_permission(uuid, uuid, text[]), public._user_can_work_jobs(uuid, uuid, uuid),
  public.job_events_immutable(), public._job_event(uuid, uuid, uuid, text, text), public._jobs_from_events(), public._jobs_on_retire(),
  public.create_job(uuid, text, text, text, text, uuid), public.receive_job(uuid), public.assign_job(uuid, uuid), public.cancel_job(uuid, text),
  public.complete_job(uuid, text, text, jsonb), public.sweep_jobs(timestamptz), public.list_jobs(uuid, text), public.job_assignees(uuid), public.job_detail(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.create_job(uuid, text, text, text, text, uuid), public.receive_job(uuid), public.assign_job(uuid, uuid), public.cancel_job(uuid, text),
  public.complete_job(uuid, text, text, jsonb), public.list_jobs(uuid, text), public.job_assignees(uuid), public.job_detail(uuid) to authenticated;
grant execute on function public.sweep_jobs(timestamptz) to service_role;
-- RLS policy expressions call these as the signed-in role.
grant execute on function public.facilities_with_permission(text), public.orgs_with_permission(text) to authenticated;

-- Inspection plans and records: coordinators may manage plans; anyone who can work jobs may record an inspection.
create or replace function public.create_maintenance_plan(
  p_asset_id uuid, p_title text, p_interval_days integer, p_checklist jsonb default '[]'::jsonb,
  p_block_collect boolean default false, p_first_due timestamptz default null
) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_asset public.assets;
  v_fac public.facilities;
  v_title text := trim(coalesce(p_title, ''));
  v_item jsonb;
  v_text text;
  v_clean jsonb := '[]'::jsonb;
  v_id uuid;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_asset from public.assets where id = p_asset_id;
  perform public._require_any_permission(v_asset.org_id, v_asset.facility_id, array['manage_assets', 'manage_jobs']);
  select * into v_fac from public.facilities where id = v_asset.facility_id;
  if v_asset.status = 'retired' then raise exception 'Retired items cannot have inspections'; end if;
  if char_length(v_title) not between 1 and 80 or v_title ~ '[[:cntrl:]]' then raise exception 'Give the inspection a name of up to 80 characters'; end if;
  if p_interval_days is null or p_interval_days not between 1 and 730 then raise exception 'Repeat every 1 to 730 days'; end if;
  if jsonb_typeof(coalesce(p_checklist, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_checklist, '[]'::jsonb)) > 20 then raise exception 'A checklist can have up to 20 items'; end if;
  for v_item in select * from jsonb_array_elements(coalesce(p_checklist, '[]'::jsonb)) loop
    if jsonb_typeof(v_item) <> 'string' then raise exception 'Checklist items must be text of up to 120 characters'; end if;
    v_text := trim(v_item #>> '{}');
    if v_text = '' then continue; end if;
    if char_length(v_text) > 120 or v_text ~ '[[:cntrl:]]' then raise exception 'Checklist items must be text of up to 120 characters'; end if;
    v_clean := v_clean || to_jsonb(v_text);
  end loop;
  if (select count(*) from public.maintenance_plans where asset_id = v_asset.id and active) >= 10 then raise exception 'An item can have up to 10 active inspections'; end if;
  insert into public.maintenance_plans (org_id, facility_id, asset_id, title, interval_days, checklist, block_collect, next_due_at)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_title, p_interval_days, v_clean, coalesce(p_block_collect, false),
            coalesce(p_first_due, public._add_local_days(v_fac.timezone, v_now, p_interval_days)))
    returning id into v_id;
  perform public._audit(v_asset.org_id, v_asset.facility_id, 'maintenance_plan_created', v_id,
    left(v_title, 80) || ', every ' || p_interval_days || ' days' || case when coalesce(p_block_collect, false) then ', blocks collection when overdue' else '' end);
  return v_id;
end;
$$;

create or replace function public.record_inspection(p_plan_id uuid, p_result text, p_ticks jsonb default '[]'::jsonb, p_note text default null) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_plan public.maintenance_plans;
  v_asset public.assets;
  v_fac public.facilities;
  v_user uuid := (select auth.uid());
  v_now timestamptz := clock_timestamp();
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
  v_results jsonb := '[]'::jsonb;
  v_n integer;
  i integer;
  v_ok boolean;
begin
  select * into v_plan from public.maintenance_plans where id = p_plan_id;
  perform public._require_any_permission(v_plan.org_id, v_plan.facility_id, array['manage_assets', 'work_jobs']);
  select * into v_plan from public.maintenance_plans where id = p_plan_id for update;
  if not v_plan.active then raise exception 'This inspection is paused'; end if;
  if p_result is null or p_result not in ('pass', 'fail') then raise exception 'Choose pass or fail'; end if;
  v_n := jsonb_array_length(v_plan.checklist);
  if jsonb_typeof(coalesce(p_ticks, '[]'::jsonb)) <> 'array' or (v_n > 0 and jsonb_array_length(coalesce(p_ticks, '[]'::jsonb)) <> v_n) then
    raise exception 'Answer every checklist item';
  end if;
  for i in 0 .. v_n - 1 loop
    v_ok := coalesce((p_ticks -> i) = 'true'::jsonb, false);
    v_results := v_results || jsonb_build_object('item', v_plan.checklist ->> i, 'ok', v_ok);
  end loop;
  if p_result = 'pass' and exists (select 1 from jsonb_array_elements(v_results) x where (x ->> 'ok') = 'false') then
    raise exception 'Tick every checklist item to pass, or record a fail';
  end if;
  select * into v_asset from public.assets where id = v_plan.asset_id for update;
  select * into v_fac from public.facilities where id = v_plan.facility_id;
  insert into public.maintenance_records (org_id, facility_id, plan_id, asset_id, result, checklist_results, note, done_by, done_at)
    values (v_plan.org_id, v_plan.facility_id, v_plan.id, v_plan.asset_id, p_result, v_results, v_note, v_user, v_now);
  if p_result = 'pass' then
    update public.maintenance_plans set last_done_at = v_now, next_due_at = public._add_local_days(v_fac.timezone, v_now, v_plan.interval_days) where id = v_plan.id;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'inspection_passed', left(v_plan.title, 200), v_now);
  else
    update public.maintenance_plans set last_done_at = v_now, next_due_at = least(next_due_at, v_now) where id = v_plan.id;
    insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'inspection_failed', left(v_plan.title || coalesce(': ' || v_note, ''), 200), v_now);
    if v_asset.status = 'available' then
      update public.assets set status = 'faulty', updated_at = v_now where id = v_asset.id;
      insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note, created_at)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'fault_reported', left('Failed inspection: ' || v_plan.title, 200), v_now);
    end if;
  end if;
end;
$$;

create or replace function public.set_maintenance_plan_active(p_plan_id uuid, p_active boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_plan public.maintenance_plans;
begin
  select * into v_plan from public.maintenance_plans where id = p_plan_id;
  perform public._require_any_permission(v_plan.org_id, v_plan.facility_id, array['manage_assets', 'manage_jobs']);
  update public.maintenance_plans set active = coalesce(p_active, false) where id = v_plan.id;
  perform public._audit(v_plan.org_id, v_plan.facility_id, 'maintenance_plan_changed', v_plan.id,
    left(v_plan.title, 80) || case when coalesce(p_active, false) then ': resumed' else ': paused' end);
end;
$$;

-- Organisation export and delete know about jobs.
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
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'pin_hash' - 'setup_hash') from public.people p where p.org_id = p_org), '[]'),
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

create or replace function public.delete_organisation(p_org uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_org public.organizations;
  v_status text;
  n jsonb := '{}'::jsonb;
  c bigint;
begin
  select * into v_org from public.organizations where id = p_org;
  if v_org.id is null then raise exception 'Unknown organisation'; end if;
  if p_confirm_name is distinct from v_org.name then raise exception 'The organisation name does not match'; end if;
  select status into v_status from public.org_billing where org_id = p_org;
  if v_status in ('active', 'trialing', 'past_due') then raise exception 'Cancel the subscription first'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_deleted', p_org::text);
  perform set_config('assettap.org_delete', p_org::text, true);
  -- Children before parents.
  delete from public.job_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('job_events', c);
  delete from public.jobs where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('jobs', c);
  delete from public.transfers where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('transfers', c);
  delete from public.custody where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('custody', c);
  delete from public.asset_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('asset_events', c);
  delete from public.maintenance_records where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_records', c);
  delete from public.maintenance_plans where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_plans', c);
  delete from public.notification_outbox where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('notification_outbox', c);
  delete from public.audit_log where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('audit_log', c);
  delete from public.billing_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('billing_events', c);
  delete from public.pin_attempts where facility_id in (select id from public.facilities where org_id = p_org);
  delete from public.kiosks where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('kiosks', c);
  delete from public.shifts where org_id = p_org;
  delete from public.facility_grants where org_id = p_org;
  delete from public.staff where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff', c);
  delete from public.assets where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('assets', c);
  delete from public.people where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('people', c);
  delete from public.memberships where org_id = p_org;
  delete from public.org_billing where org_id = p_org;
  delete from public.facilities where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('facilities', c);
  delete from public.organizations where id = p_org;
  perform set_config('assettap.org_delete', '', true);
  return n;
end;
$$;

revoke all on function public.export_organisation(uuid), public.delete_organisation(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.export_organisation(uuid), public.delete_organisation(uuid, text) to service_role;
