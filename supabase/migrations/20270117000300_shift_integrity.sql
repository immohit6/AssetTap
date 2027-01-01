-- Independent audit findings 11 and 12.
--  12. A shift choice that is not available is now REFUSED with a plain message. Before, it silently fell back to whichever shift started most
--      recently, so a person could be given a due time for a shift they did not choose (and a stale screen could put the wrong deadline on equipment).
--  11. A "double shift" (staying on for the next shift) works only for combinations a manager has approved for that facility. Before, any
--      shift could be doubled into whichever different shift came next. Existing facilities start with their consecutive pairs approved, so
--      nothing that works today stops working; managers can then change the list.
-- Additive. _resolve_shift, _shift_options and the staff-action wrapper are replaced (same signatures).

alter table public.facilities add column double_shift_pairs jsonb not null default '[]'::jsonb
  check (jsonb_typeof(double_shift_pairs) = 'array' and jsonb_array_length(double_shift_pairs) <= 12);

-- Existing facilities with end-of-shift due times: approve each shift followed by the next one (the last wraps round to the first).
update public.facilities f set double_shift_pairs = coalesce((
    select jsonb_agg(jsonb_build_array(a.name, b.name) order by a.rn)
      from (select s.name, row_number() over (order by s.starts_at) as rn, count(*) over () as cnt from public.shifts s where s.facility_id = f.id) a
      join (select s.name, row_number() over (order by s.starts_at) as rn from public.shifts s where s.facility_id = f.id) b
        on b.rn = case when a.rn = a.cnt then 1 else a.rn + 1 end
     where a.cnt > 1 and a.name <> b.name), '[]'::jsonb)
 where f.due_rule = 'end_of_shift';

-- Facilities created from now on start with the standard AM / PM / Night pairs approved (inert if a facility names its shifts differently).
alter table public.facilities alter column double_shift_pairs set default '[["AM","PM"],["PM","Night"],["Night","AM"]]'::jsonb;

create or replace function public._resolve_shift(p_facility uuid, p_at timestamptz, p_choice text)
returns table (shift_name text, due_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_name text := nullif(btrim(split_part(coalesce(p_choice, ''), '|', 1)), '');
  v_double boolean := split_part(coalesce(p_choice, ''), '|', 2) = 'double';
  v_early interval := make_interval(mins => coalesce((select f.early_collect_minutes from public.facilities f where f.id = p_facility), 0));
  r record;
  v_next_name text;
  v_next timestamptz;
begin
  if v_double and v_name is null then raise exception 'That shift is not available right now' using errcode = 'AT102'; end if;
  -- the chosen shift, if it is running now
  select i.* into r from public._shift_instances(p_facility, p_at) i
   where i.starts_at <= p_at and p_at < i.ends_at and (v_name is null or i.name = v_name)
   order by i.starts_at desc limit 1;
  -- the chosen shift, if it starts within the early-collection allowance (never a shift further ahead)
  if r.name is null and v_name is not null and v_early > interval '0' then
    select i.* into r from public._shift_instances(p_facility, p_at) i
     where i.name = v_name and i.starts_at > p_at and i.starts_at <= p_at + v_early order by i.starts_at limit 1;
  end if;
  -- a shift was chosen but is not available: refuse. Never give someone the due time of a shift they did not choose.
  if r.name is null and v_name is not null then
    raise exception 'That shift is not available right now' using errcode = 'AT102';
  end if;
  -- no choice made and nothing is running: the next shift, when it starts within the allowance
  if r.name is null and v_early > interval '0' then
    select i.* into r from public._shift_instances(p_facility, p_at) i
     where i.starts_at > p_at and i.starts_at <= p_at + v_early order by i.starts_at limit 1;
  end if;
  if r.name is null then return; end if;
  if v_double then
    select i.name, i.ends_at into v_next_name, v_next from public._shift_instances(p_facility, p_at) i
     where i.starts_at > r.starts_at and i.name <> r.name order by i.starts_at limit 1;
    if v_next is null or not exists (select 1 from public.facilities f, jsonb_array_elements(f.double_shift_pairs) p
                                      where f.id = p_facility and p ->> 0 = r.name and p ->> 1 = v_next_name) then
      raise exception 'That double shift is not set up for this facility' using errcode = 'AT103';
    end if;
    return query select r.name, v_next; return;
  end if;
  return query select r.name, r.ends_at;
end;
$$;
revoke all on function public._resolve_shift(uuid, timestamptz, text) from public, anon, authenticated, service_role;

-- The choices offered to staff: a double shift is offered only when the manager approved that pair.
create or replace function public._shift_options(p_facility uuid, p_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v jsonb;
  v_early interval := make_interval(mins => coalesce((select f.early_collect_minutes from public.facilities f where f.id = p_facility), 0));
begin
  if not exists (select 1 from public.facilities f where f.id = p_facility and f.due_rule = 'end_of_shift') then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'ends_at', i.ends_at, 'starts_at', i.starts_at, 'starting_soon', i.starts_at > p_at,
           'double_until', (select n.ends_at from (select n2.name, n2.ends_at from public._shift_instances(p_facility, p_at) n2
                                                    where n2.starts_at > i.starts_at and n2.name <> i.name order by n2.starts_at limit 1) n
                             where exists (select 1 from public.facilities ff, jsonb_array_elements(ff.double_shift_pairs) p
                                            where ff.id = p_facility and p ->> 0 = i.name and p ->> 1 = n.name)))
           order by (i.starts_at > p_at), i.starts_at desc), '[]'::jsonb)
    into v from public._shift_instances(p_facility, p_at) i
   where (i.starts_at <= p_at and p_at < i.ends_at) or (i.starts_at > p_at and i.starts_at <= p_at + v_early);
  return case when jsonb_array_length(v) > 1 then v else '[]'::jsonb end;
end;
$$;
revoke all on function public._shift_options(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Managers approve which shifts may be followed by which (each pair is [first, next]). Audited.
create function public.set_facility_double_shifts(p_facility_id uuid, p_pairs jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac public.facilities; v_p jsonb; v_seen text[] := '{}'; v_key text;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then raise exception 'Unknown facility'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_pairs is null or jsonb_typeof(p_pairs) <> 'array' or jsonb_array_length(p_pairs) > 12 then raise exception 'Give at most 12 approved double shifts'; end if;
  for v_p in select * from jsonb_array_elements(p_pairs) loop
    if jsonb_typeof(v_p) <> 'array' or jsonb_array_length(v_p) <> 2 or jsonb_typeof(v_p -> 0) <> 'string' or jsonb_typeof(v_p -> 1) <> 'string' then
      raise exception 'Each double shift is two shift names';
    end if;
    if (v_p ->> 0) = (v_p ->> 1) then raise exception 'A double shift needs two different shifts'; end if;
    if not exists (select 1 from public.shifts s where s.facility_id = v_fac.id and s.name = v_p ->> 0)
       or not exists (select 1 from public.shifts s where s.facility_id = v_fac.id and s.name = v_p ->> 1) then
      raise exception 'Both shifts must be shifts of this facility';
    end if;
    v_key := (v_p ->> 0) || '|' || (v_p ->> 1);
    if v_key = any (v_seen) then raise exception 'Each double shift can be listed once'; end if;
    v_seen := v_seen || v_key;
  end loop;
  update public.facilities set double_shift_pairs = p_pairs where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'facility_rules_changed', v_fac.id, left('double shifts: ' || coalesce(nullif(array_to_string(v_seen, ', '), ''), 'none'), 200));
end;
$$;
revoke all on function public.set_facility_double_shifts(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_facility_double_shifts(uuid, jsonb) to authenticated;

-- A refused shift choice is a plain message to staff, not a generic error. Nothing is recorded (the sub-transaction is rolled back).
create or replace function public._perform_asset_action_shift(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text, p_kiosk_id uuid, p_asset_id uuid, p_note text, p_to_ref text
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
begin
  return public._perform_asset_action_shift_impl(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
exception
  when sqlstate 'AT101' then
    return public._fail('no_shift_running', 'No shift is running right now, so this can''t be collected yet. Please ask your manager.');
  when sqlstate 'AT102' then
    return public._fail('shift_unavailable', 'That shift is not running now. Please choose your shift again.');
  when sqlstate 'AT103' then
    return public._fail('double_shift_not_allowed', 'That double shift is not set up. Please choose one shift, or ask your manager.');
end;
$$;
revoke all on function public._perform_asset_action_shift(text, text, text, text, text, text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
