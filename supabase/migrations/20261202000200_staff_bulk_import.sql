-- AssetTap: bulk staff import (Employee ID + name from a spreadsheet).
-- PINs are generated and hashed by the Next.js server; this function only stores hashes.

alter table public.staff add column employee_ref text
  check (employee_ref is null or employee_ref ~ '^[A-Za-z0-9][A-Za-z0-9 ._/#-]{0,39}$');

-- One employee ID per facility, case-insensitive (so "ab12" and "AB12" are the same person).
create unique index staff_employee_ref_unique on public.staff (facility_id, lower(employee_ref))
  where employee_ref is not null;

grant select (employee_ref) on public.staff to authenticated;

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported'));

-- p_rows: [{ "employee_ref": "1001", "display_name": "Alex Demo", "pin_hash": "<64 hex>" }, ...]  (max 500)
-- Returns { created: [{employee_ref, id}], skipped_existing: [employee_ref], retry_pin: [employee_ref] }.
--  * skipped_existing: that employee ID is already in this facility, so nothing is changed (re-uploading is safe)
--  * retry_pin: the random PIN collided with someone else's; the server draws a new PIN and calls again
create function public.create_staff_bulk(p_facility_id uuid, p_rows jsonb) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  r record;
  v_id uuid;
  v_constraint text;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_retry jsonb := '[]'::jsonb;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_member(v_fac.org_id);

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0
     or jsonb_array_length(p_rows) > 500 then
    raise exception 'Import must contain between 1 and 500 people';
  end if;

  for r in
    select * from jsonb_to_recordset(p_rows) as x(employee_ref text, display_name text, pin_hash text)
  loop
    if r.employee_ref is null or r.display_name is null or r.pin_hash is null then
      raise exception 'Every row needs an employee ID, a name and a PIN hash';
    end if;
    begin
      insert into public.staff (org_id, facility_id, display_name, pin_hash, employee_ref)
        values (v_fac.org_id, v_fac.id, trim(r.display_name), r.pin_hash, trim(r.employee_ref))
        returning id into v_id;
      v_created := v_created || jsonb_build_object('employee_ref', trim(r.employee_ref), 'id', v_id);
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'staff_employee_ref_unique' then
        v_skipped := v_skipped || to_jsonb(trim(r.employee_ref));
      elsif v_constraint = 'staff_facility_id_pin_hash_key' then
        v_retry := v_retry || to_jsonb(trim(r.employee_ref));
      else
        raise;
      end if;
    end;
  end loop;

  if jsonb_array_length(v_created) > 0 then
    perform public._audit(v_fac.org_id, v_fac.id, 'staff_bulk_imported', v_fac.id,
      jsonb_array_length(v_created) || ' created, ' || jsonb_array_length(v_skipped) || ' skipped (already existed)');
  end if;
  return jsonb_build_object('created', v_created, 'skipped_existing', v_skipped, 'retry_pin', v_retry);
end;
$$;

revoke all on function public.create_staff_bulk(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_staff_bulk(uuid, jsonb) to authenticated;
