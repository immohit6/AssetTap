-- Controlled removal of a free-text note that should never have been typed (for example a resident's name).
-- The equipment history stays complete: only the text of ONE note is replaced by a fixed phrase. Who, what, when and the
-- type of event are untouched. Every removal is audited WITHOUT repeating the removed text. (Additive; see DATA_RETENTION_REVIEW gap 3.)

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted'));

-- Two narrow exceptions to "append-only": the single column `note`, set to exactly the fixed phrase, inside a function that
-- switched on 'assettap.note_redact' for this transaction. Anything else is still refused.
create or replace function public.asset_events_immutable() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  end if;
  if tg_op = 'UPDATE'
     and current_setting('assettap.ledger_redact', true) = 'on'
     and (to_jsonb(new) - 'response') = (to_jsonb(old) - 'response')
     and new.response is not distinct from (old.response - 'staff_name') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and current_setting('assettap.note_redact', true) = 'on'
     and (to_jsonb(new) - 'note') = (to_jsonb(old) - 'note')
     and new.note = 'Note removed for privacy' then
    return new;
  end if;
  raise exception 'asset_events is append-only' using errcode = '42501';
end;
$$;

create or replace function public.maintenance_records_immutable() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  end if;
  if tg_op = 'UPDATE'
     and current_setting('assettap.note_redact', true) = 'on'
     and (to_jsonb(new) - 'note') = (to_jsonb(old) - 'note')
     and new.note = 'Note removed for privacy' then
    return new;
  end if;
  raise exception 'maintenance_records is append-only' using errcode = '42501';
end;
$$;

-- Remove the note on one history event (for example a fault description).
create function public.redact_event_note(p_event_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_ev public.asset_events;
begin
  select * into v_ev from public.asset_events where id = p_event_id;
  if v_ev.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_ev.org_id, v_ev.facility_id, 'manage_assets');
  if v_ev.note is null or v_ev.note = 'Note removed for privacy' then raise exception 'There is no note to remove'; end if;
  perform set_config('assettap.note_redact', 'on', true);
  update public.asset_events set note = 'Note removed for privacy' where id = v_ev.id;
  perform set_config('assettap.note_redact', 'off', true);
  perform public._audit(v_ev.org_id, v_ev.facility_id, 'note_redacted', v_ev.asset_id, 'A history note was removed');
end;
$$;

-- Remove the note on one inspection record, and the copy of it in the failed-inspection history event (same asset, same moment).
create function public.redact_inspection_note(p_record_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_rec public.maintenance_records;
begin
  select * into v_rec from public.maintenance_records where id = p_record_id;
  if v_rec.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_rec.org_id, v_rec.facility_id, 'manage_assets');
  if v_rec.note is null or v_rec.note = 'Note removed for privacy' then raise exception 'There is no note to remove'; end if;
  perform set_config('assettap.note_redact', 'on', true);
  update public.maintenance_records set note = 'Note removed for privacy' where id = v_rec.id;
  update public.asset_events set note = 'Note removed for privacy'
    where asset_id = v_rec.asset_id and facility_id = v_rec.facility_id and type = 'inspection_failed'
      and created_at = v_rec.done_at and note is not null and note <> 'Note removed for privacy';
  perform set_config('assettap.note_redact', 'off', true);
  perform public._audit(v_rec.org_id, v_rec.facility_id, 'note_redacted', v_rec.asset_id, 'An inspection note was removed');
end;
$$;

revoke all on function public.redact_event_note(uuid), public.redact_inspection_note(uuid) from public, anon, authenticated, service_role;
grant execute on function public.redact_event_note(uuid), public.redact_inspection_note(uuid) to authenticated;
