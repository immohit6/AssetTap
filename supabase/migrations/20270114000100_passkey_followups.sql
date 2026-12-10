-- Passkey follow-ups requested by the screens (docs/TEAM_HANDOFF.md, 10 Dec 2026).
-- 1. A passkey session's "lookup" now also returns a private seed from which the server builds an opaque staff reference, the same
--    reference a PIN sign-in gets, so a half-finished fault note can be restored for the same person. The seed never reaches a browser.
-- 2. The manager passkey count includes people who have left (their passkeys are already switched off) and says whether each is active.
-- Additive only: two functions are replaced with the same signatures and the same grants.

create or replace function public.passkey_perform_asset_action(p_session_hash text, p_qr_token text, p_action text, p_idempotency_key text, p_source_key text,
                                                               p_note text default null, p_to_ref text default null, p_shift_choice text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  a jsonb;
  v_person public.people;
  v_res jsonb;
begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' then return public._fail('bad_request', 'Invalid request.'); end if;
  a := public._passkey_actor(p_qr_token, null, null, p_session_hash, p_source_key);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  select * into v_person from public.people where id = (a->>'person_id')::uuid;
  v_res := public.perform_asset_action(p_action => p_action, p_employee_ref => v_person.employee_ref, p_pin_hash => v_person.pin_hash,
    p_idempotency_key => p_idempotency_key, p_source_key => p_source_key, p_qr_token => p_qr_token, p_note => p_note, p_to_ref => p_to_ref,
    p_shift_choice => p_shift_choice);
  if p_action = 'lookup' and coalesce((v_res->>'ok')::boolean, false) then
    v_res := v_res || jsonb_build_object('org_id', v_person.org_id, 'employee_ref', v_person.employee_ref);
  end if;
  return v_res;
end;
$$;

create or replace function public.list_staff_passkeys(p_facility_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_staff');
  return coalesce((
    select jsonb_agg(jsonb_build_object('staff_id', s.id, 'display_name', s.display_name, 'employee_ref', p.employee_ref, 'staff_active', s.active,
             'active_passkeys', (select count(*) from public.staff_passkeys k where k.person_id = p.id and k.revoked_at is null),
             'last_used_at', (select max(k.last_used_at) from public.staff_passkeys k where k.person_id = p.id and k.revoked_at is null))
           order by s.active desc, s.display_name)
      from public.staff s join public.people p on p.id = s.person_id
     where s.facility_id = v_fac.id), '[]'::jsonb);
end;
$$;
