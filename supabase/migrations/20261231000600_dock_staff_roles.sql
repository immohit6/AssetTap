-- AssetTap Dock staff roles (additive). Professional designation, acting operational responsibility, employment category and admin permissions stay separate.
--  * A manager edits a person's professional designation in one step (audited); staff can never change their own (they have no manager function).
--  * Acting responsibilities (for example an RN acting as Team Leader) have a start and a compulsory expiry.
--  * Bulk import of roles: a preview that flags duplicates, unknown roles and missing data, and an apply step that only ADDS a designation to someone who
--    has none. An existing designation or acting role is never overwritten; those rows are reported back for a manager to change deliberately.

create function public.dock_staff_designation_set(p_staff uuid, p_role uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  f public.facilities;
  r public.job_roles;
  v_old text;
  v_id uuid;
begin
  select * into s from public.staff where id = p_staff;
  f := public._dock_fac(s.facility_id);
  select * into r from public.job_roles where id = p_role and org_id = f.org_id and active;
  if r.id is null then raise exception 'Choose a role from the list'; end if;
  if not s.active then raise exception 'Reactivate this person first'; end if;
  select string_agg(jr.label, ', ') into v_old
    from public.staff_job_roles x join public.job_roles jr on jr.id = x.role_id where x.staff_id = s.id and x.assignment = 'primary' and x.revoked_at is null;
  update public.staff_job_roles set revoked_at = now() where staff_id = s.id and assignment = 'primary' and revoked_at is null and role_id <> r.id;
  insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, assigned_by, assigned_by_email, reason)
    values (f.org_id, s.id, r.id, 'primary', (select auth.uid()), public._actor_email(), public._dock_clean(p_reason, 200, 'a reason', false))
    on conflict (staff_id, role_id, assignment) where revoked_at is null do nothing returning id into v_id;
  perform public._audit(f.org_id, f.id, 'staff_role_changed', s.id, left('Designation set to ' || r.label || coalesce(' (was ' || v_old || ')', ''), 190));
  return jsonb_build_object('ok', true, 'changed', v_id is not null);
end;
$$;

create function public.dock_staff_acting_set(p_staff uuid, p_role uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  f public.facilities;
  r public.job_roles;
  v_start timestamptz := coalesce(p_starts_at, now());
  v_id uuid;
begin
  select * into s from public.staff where id = p_staff;
  f := public._dock_fac(s.facility_id);
  select * into r from public.job_roles where id = p_role and org_id = f.org_id and active;
  if r.id is null then raise exception 'Choose a role from the list'; end if;
  if not s.active then raise exception 'Reactivate this person first'; end if;
  if p_ends_at is null then raise exception 'An acting responsibility needs an end time'; end if;
  if v_start < now() - interval '5 minutes' or v_start > now() + interval '30 days' then raise exception 'The start must be from now up to 30 days ahead'; end if;
  if p_ends_at <= v_start or p_ends_at > v_start + interval '90 days' then raise exception 'The end must be after the start and within 90 days of it'; end if;
  insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, starts_at, ends_at, assigned_by, assigned_by_email, reason)
    values (f.org_id, s.id, r.id, 'acting', v_start, p_ends_at, (select auth.uid()), public._actor_email(), public._dock_clean(p_reason, 200, 'a reason', false))
    on conflict (staff_id, role_id, assignment) where revoked_at is null do nothing returning id into v_id;
  if v_id is null then raise exception 'They already have that acting responsibility. Remove it first to change the dates.'; end if;
  perform public._audit(f.org_id, f.id, 'staff_role_changed', s.id, left('Acting ' || r.label || ' from ' || to_char(v_start, 'DD Mon HH24:MI') || ' to ' || to_char(p_ends_at, 'DD Mon HH24:MI') || ' UTC', 190));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- Looks a role up by key, label, label without its bracket, or the bracketed abbreviation such as EN (case-insensitive) among the organisation's active roles.
create function public._role_by_name(p_org uuid, p_name text) returns uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select id from public.job_roles where org_id = p_org and active and p_name is not null and btrim(p_name) <> ''
     and (lower(key) = lower(btrim(p_name)) or lower(label) = lower(btrim(p_name))
          or lower(btrim(regexp_replace(label, '\s*\([^)]*\)\s*$', ''))) = lower(btrim(p_name))
          or lower(substring(label from '\(([^)]*)\)')) = lower(btrim(p_name))) order by is_default desc limit 1;
$$;

-- Rows: [{employee_ref, display_name, designation, category, acting_role, acting_until}]. Read-only.
create function public.dock_staff_import_preview(p_facility uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  x jsonb;
  v_out jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_ref text;
  v_issues text[];
  v_status text;
  v_role uuid;
  v_acting uuid;
  v_until timestamptz;
  v_staff public.staff;
  v_cur text;
  n_ok integer := 0; n_issue integer := 0;
  v_cat text;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Import must contain between 1 and 500 people'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    v_issues := '{}'; v_status := 'new'; v_cur := null; v_staff := null;
    v_ref := nullif(btrim(coalesce(x->>'employee_ref', '')), '');
    v_cat := lower(coalesce(nullif(btrim(x->>'category'), ''), 'permanent'));
    if v_ref is null then v_issues := v_issues || 'Employee ID is missing'::text; v_status := 'error';
    elsif v_ref !~ '^[A-Za-z0-9][A-Za-z0-9._/#-]{0,39}$' then v_issues := v_issues || 'Employee ID has unusual characters'::text; v_status := 'error';
    elsif lower(v_ref) = any (v_seen) then v_issues := v_issues || 'Employee ID appears more than once in the file'::text; v_status := 'duplicate_in_file';
    else v_seen := v_seen || lower(v_ref); end if;
    if nullif(btrim(coalesce(x->>'display_name', '')), '') is null then v_issues := v_issues || 'Name is missing'::text; v_status := 'error'; end if;
    if nullif(btrim(coalesce(x->>'designation', '')), '') is null then v_issues := v_issues || 'Professional designation is missing'::text;
    else
      v_role := public._role_by_name(f.org_id, x->>'designation');
      if v_role is null then v_issues := v_issues || ('Role "' || left(x->>'designation', 40) || '" is not recognised'); v_status := 'error'; end if;
    end if;
    if v_cat not in ('permanent', 'agency', 'temporary', 'new_starter') then v_issues := v_issues || 'Employment category is not recognised'::text; v_status := 'error';
    elsif v_cat <> 'permanent' then v_issues := v_issues || 'Agency, temporary and new-starter staff are registered as guests (they need an access period). Their roles are set there.'::text; v_status := 'use_guest_registration'; end if;
    if nullif(btrim(coalesce(x->>'acting_role', '')), '') is not null then
      v_acting := public._role_by_name(f.org_id, x->>'acting_role');
      if v_acting is null then v_issues := v_issues || ('Operational role "' || left(x->>'acting_role', 40) || '" is not recognised'); v_status := 'error'; end if;
      begin v_until := nullif(btrim(coalesce(x->>'acting_until', '')), '')::timestamptz; exception when others then v_until := null; v_issues := v_issues || 'Acting end date is not a date'::text; v_status := 'error'; end;
      if v_until is null and not ('Acting end date is not a date' = any (v_issues)) then v_issues := v_issues || 'An operational role needs an end date'::text; v_status := 'error';
      elsif v_until is not null and (v_until <= now() or v_until > now() + interval '90 days') then v_issues := v_issues || 'Acting end date must be in the future and within 90 days'::text; v_status := 'error'; end if;
    end if;
    if v_status = 'new' and v_ref is not null then
      select s.* into v_staff from public.staff s join public.people pe on pe.id = s.person_id where s.facility_id = f.id and lower(pe.employee_ref) = lower(v_ref);
      if v_staff.id is not null then
        select string_agg(jr.label || ' (' || sj.assignment || ')', ', ') into v_cur from public.staff_job_roles sj join public.job_roles jr on jr.id = sj.role_id
         where sj.staff_id = v_staff.id and sj.revoked_at is null;
        if exists (select 1 from public.staff_job_roles sj where sj.staff_id = v_staff.id and sj.assignment = 'primary' and sj.revoked_at is null and sj.role_id = v_role) then v_status := 'unchanged';
        elsif exists (select 1 from public.staff_job_roles sj where sj.staff_id = v_staff.id and sj.assignment = 'primary' and sj.revoked_at is null) then
          v_status := 'conflict_existing_role'; v_issues := v_issues || 'Already has a different designation. It will not be changed by an import.'::text;
        else v_status := 'existing_no_role'; end if;
      end if;
    end if;
    if v_status in ('new', 'existing_no_role', 'unchanged') then n_ok := n_ok + 1; else n_issue := n_issue + 1; end if;
    v_out := v_out || jsonb_build_object('employee_ref', v_ref, 'status', v_status, 'issues', to_jsonb(v_issues), 'current_roles', v_cur);
  end loop;
  return jsonb_build_object('rows', v_out, 'ok', n_ok, 'needs_attention', n_issue);
end;
$$;

-- Adds designations (and acting roles) for people who already exist at this facility. Never replaces anything: rows with a different current designation are reported.
create function public.dock_staff_import_apply_roles(p_facility uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f public.facilities := public._dock_fac(p_facility);
  pv jsonb := public.dock_staff_import_preview(p_facility, p_rows);
  row_p jsonb;
  src jsonb;
  s public.staff;
  i integer := 0;
  v_set jsonb := '[]'::jsonb; v_skip jsonb := '[]'::jsonb; v_missing jsonb := '[]'::jsonb;
  v_until timestamptz;
begin
  for row_p in select * from jsonb_array_elements(pv->'rows') loop
    src := p_rows -> i; i := i + 1;
    if row_p->>'status' in ('new') then v_missing := v_missing || to_jsonb(row_p->>'employee_ref'); continue; end if;   -- not created yet: create the person first
    if row_p->>'status' not in ('existing_no_role', 'unchanged') then v_skip := v_skip || jsonb_build_object('employee_ref', row_p->>'employee_ref', 'status', row_p->>'status'); continue; end if;
    select s2.* into s from public.staff s2 join public.people pe on pe.id = s2.person_id where s2.facility_id = f.id and lower(pe.employee_ref) = lower(row_p->>'employee_ref');
    if row_p->>'status' = 'existing_no_role' then
      insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, assigned_by, assigned_by_email, reason)
        values (f.org_id, s.id, public._role_by_name(f.org_id, src->>'designation'), 'primary', (select auth.uid()), public._actor_email(), 'bulk import')
        on conflict (staff_id, role_id, assignment) where revoked_at is null do nothing;
      perform public._audit(f.org_id, f.id, 'staff_role_changed', s.id, left('Designation added by import: ' || (src->>'designation'), 190));
    end if;
    if nullif(btrim(coalesce(src->>'acting_role', '')), '') is not null then
      v_until := (src->>'acting_until')::timestamptz;
      insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, ends_at, assigned_by, assigned_by_email, reason)
        values (f.org_id, s.id, public._role_by_name(f.org_id, src->>'acting_role'), 'acting', v_until, (select auth.uid()), public._actor_email(), 'bulk import')
        on conflict (staff_id, role_id, assignment) where revoked_at is null do nothing;
    end if;
    v_set := v_set || to_jsonb(row_p->>'employee_ref');
  end loop;
  return jsonb_build_object('roles_set', v_set, 'not_changed', v_skip, 'create_first', v_missing);
end;
$$;

revoke all on function public.dock_staff_designation_set(uuid, uuid, text), public.dock_staff_acting_set(uuid, uuid, timestamptz, timestamptz, text),
  public._role_by_name(uuid, text), public.dock_staff_import_preview(uuid, jsonb), public.dock_staff_import_apply_roles(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.dock_staff_designation_set(uuid, uuid, text), public.dock_staff_acting_set(uuid, uuid, timestamptz, timestamptz, text),
  public.dock_staff_import_preview(uuid, jsonb), public.dock_staff_import_apply_roles(uuid, jsonb) to authenticated;
