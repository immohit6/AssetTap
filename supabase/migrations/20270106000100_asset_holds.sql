-- Stage 6, part 1: quarantine and approved return to service (D-070).
-- A manager places an item in quarantine (minor, major or safety) with a reason. The item cannot be collected: it is held as faulty, so every existing check
-- (staff, tablet, dock, guests) already refuses it, and returns still always work. A checked-out item is held the moment it comes back.
-- Nothing else can put a quarantined item back into service: marking a fault resolved or finishing a repair job leaves it held, and says so in its history.
-- Only an approval clears it. Approval needs the existing manage_assets permission (owners, administrators and facility managers), a written note,
-- for major and safety holds a finished repair job or a passing inspection since the hold began, and for safety holds a second person
-- (the person who placed it cannot approve it, unless they are an owner or administrator). Holds are never deleted. No new permission is added.

alter table public.asset_events drop constraint asset_events_type_check;
alter table public.asset_events add constraint asset_events_type_check check (type in (
  'created', 'updated', 'collected', 'returned', 'fault_reported', 'fault_resolved', 'retired', 'qr_rotated',
  'transfer_requested', 'transferred', 'transfer_declined', 'transfer_cancelled', 'transfer_expired', 'missing', 'recovered',
  'inspection_passed', 'inspection_failed', 'quarantined', 'returned_to_service'));

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived',
  'job_created', 'job_assigned', 'job_cancelled', 'client_created',
  'badge_registered', 'badge_removed', 'badge_signin_changed',
  'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted', 'guest_equipment_changed',
  'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed', 'dock_created',
  'allocation_changed', 'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed',
  'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved',
  'dock_controller_registered', 'dock_controller_revoked', 'telemetry_settings_changed', 'emergency_custody',
  'due_extended', 'handover_settings_changed', 'handover_confirmed', 'handover_escalated',
  'plan_change_requested', 'plan_changed', 'assets_plan_selection', 'asset_plan_return', 'staff_designations_imported', 'asset_hold_placed', 'asset_hold_released'));

create table public.asset_holds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  asset_id uuid not null,
  severity text not null check (severity in ('minor', 'major', 'safety')),
  reason text not null check (char_length(reason) between 3 and 200),
  placed_by uuid not null,
  placed_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'released')),
  released_by uuid,
  released_at timestamptz,
  release_note text check (release_note is null or char_length(release_note) between 10 and 200),
  release_evidence text check (release_evidence is null or release_evidence in ('repair_job', 'inspection', 'manager_note')),
  foreign key (asset_id, facility_id) references public.assets (id, facility_id),
  foreign key (facility_id, org_id) references public.facilities (id, org_id),
  check ((status = 'open' and released_by is null and released_at is null and release_note is null and release_evidence is null)
      or (status = 'released' and released_by is not null and released_at is not null and release_note is not null and release_evidence is not null))
);
create unique index asset_holds_one_open on public.asset_holds (asset_id) where status = 'open';
create index asset_holds_asset_fk on public.asset_holds (asset_id, facility_id);
create index asset_holds_facility_fk on public.asset_holds (facility_id, org_id);
alter table public.asset_holds enable row level security;
create policy asset_holds_select on public.asset_holds for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
revoke all on public.asset_holds from public, anon, authenticated, service_role;
grant select on public.asset_holds to authenticated;

-- A hold is never deleted, and the only change allowed is open to released, once, leaving everything that describes the hold as it was.
create function public._asset_hold_guard() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' or tg_op = 'DELETE' then raise exception 'Quarantine records cannot be deleted (append-only)'; end if;
  if old.status <> 'open' or new.status <> 'released'
     or (new.org_id, new.facility_id, new.asset_id, new.severity, new.reason, new.placed_by, new.placed_at) is distinct from
        (old.org_id, old.facility_id, old.asset_id, old.severity, old.reason, old.placed_by, old.placed_at) then
    raise exception 'A quarantine record can only be released, once (append-only)';
  end if;
  return new;
end;
$$;
create trigger asset_holds_guard before update or delete on public.asset_holds for each row execute function public._asset_hold_guard();
create trigger asset_holds_no_truncate before truncate on public.asset_holds for each statement execute function public._asset_hold_guard();

-- The one choke point: whatever tries to put a held item back to "available" (a return, marking a fault resolved, finishing a repair job, the dock)
-- leaves it held as faulty and says so in its history. Only release_asset_hold sets the switch that lets it through.
create function public._asset_hold_enforce() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.status = 'available' and old.status <> 'available' and coalesce(current_setting('assettap.hold_release', true), '') <> 'on'
     and exists (select 1 from public.asset_holds h where h.asset_id = new.id and h.status = 'open') then
    new.status := 'faulty';
    insert into public.asset_events (org_id, facility_id, asset_id, type, note)
      values (new.org_id, new.facility_id, new.id, 'quarantined',
              case when old.status = 'checked_out' then 'Held in quarantine after it was returned.' else 'Still in quarantine. A manager must approve its return to service.' end);
  end if;
  return new;
end;
$$;
revoke all on function public._asset_hold_guard(), public._asset_hold_enforce() from public, anon, authenticated, service_role;
create trigger assets_hold_enforce before update of status on public.assets for each row execute function public._asset_hold_enforce();

create function public.place_asset_hold(p_asset_id uuid, p_severity text, p_reason text, p_create_job boolean default true) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a public.assets; v_reason text := btrim(coalesce(p_reason, '')); v_id uuid; v_job uuid;
begin
  select * into a from public.assets where id = p_asset_id;
  if a.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(a.org_id, a.facility_id, 'manage_assets');
  select * into a from public.assets where id = p_asset_id for update;
  if p_severity is null or p_severity not in ('minor', 'major', 'safety') then raise exception 'Choose minor, major or safety.'; end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 or v_reason ~ '[[:cntrl:]]' then raise exception 'Say why in 3 to 200 characters.'; end if;
  if a.status = 'retired' then raise exception 'Retired items cannot be quarantined.'; end if;
  if exists (select 1 from public.asset_holds h where h.asset_id = a.id and h.status = 'open') then raise exception 'This item is already in quarantine.'; end if;
  insert into public.asset_holds (org_id, facility_id, asset_id, severity, reason, placed_by) values (a.org_id, a.facility_id, a.id, p_severity, v_reason, auth.uid()) returning id into v_id;
  if a.status = 'available' then update public.assets set status = 'faulty', updated_at = now() where id = a.id; end if;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    values (a.org_id, a.facility_id, a.id, auth.uid(), 'quarantined',
            left(initcap(p_severity) || ' quarantine: ' || v_reason || case when a.status = 'checked_out' then ' (held when it is returned)' else '' end, 200));
  if coalesce(p_create_job, true) and not exists (select 1 from public.jobs j where j.asset_id = a.id and j.kind = 'repair' and j.status in ('open', 'received')) then
    insert into public.jobs (org_id, facility_id, asset_id, kind, title, detail, priority, created_by)
      values (a.org_id, a.facility_id, a.id, 'repair', left('Quarantine: ' || v_reason, 80), left(initcap(p_severity) || ' quarantine', 200), case when p_severity = 'minor' then 'normal' else 'urgent' end, auth.uid())
      returning id into v_job;
    perform public._job_event(v_job, a.org_id, a.facility_id, 'created', 'Raised by quarantine');
  end if;
  perform public._audit(a.org_id, a.facility_id, 'asset_hold_placed', a.id, left(p_severity || ': ' || v_reason, 190));
  return v_id;
end;
$$;

create function public.release_asset_hold(p_hold_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare h public.asset_holds; a public.assets; v_note text := btrim(coalesce(p_note, '')); v_role text; v_evidence text;
begin
  select * into h from public.asset_holds where id = p_hold_id;
  if h.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(h.org_id, h.facility_id, 'manage_assets');
  select * into a from public.assets where id = h.asset_id for update;
  select * into h from public.asset_holds where id = p_hold_id for update;
  if h.status <> 'open' then raise exception 'This quarantine has already been released.'; end if;
  if char_length(v_note) < 10 or char_length(v_note) > 200 or v_note ~ '[[:cntrl:]]' then raise exception 'Write a note of 10 to 200 characters saying why it is safe to use again.'; end if;
  select m.role into v_role from public.memberships m where m.user_id = auth.uid() and m.org_id = h.org_id;
  if h.severity = 'safety' and h.placed_by = auth.uid() and v_role not in ('owner', 'org_admin') then
    raise exception 'A different manager must approve returning a safety quarantine.';
  end if;
  if exists (select 1 from public.jobs j where j.asset_id = h.asset_id and j.kind = 'repair' and j.status = 'done' and j.completed_at > h.placed_at
                and coalesce(j.completion_note, '') <> 'Fault marked resolved') then v_evidence := 'repair_job';
  elsif exists (select 1 from public.maintenance_records r where r.asset_id = h.asset_id and r.result = 'pass' and r.done_at > h.placed_at) then v_evidence := 'inspection';
  elsif h.severity = 'minor' then v_evidence := 'manager_note';
  else raise exception 'Finish the repair job or record a passing inspection first.'; end if;
  update public.asset_holds set status = 'released', released_by = auth.uid(), released_at = now(), release_note = v_note, release_evidence = v_evidence where id = h.id;
  perform set_config('assettap.hold_release', 'on', true);
  if a.status = 'faulty' then update public.assets set status = 'available', updated_at = now() where id = a.id; end if;
  perform set_config('assettap.hold_release', '', true);
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    values (a.org_id, a.facility_id, a.id, auth.uid(), 'returned_to_service', left('Approved (' || replace(v_evidence, '_', ' ') || '): ' || v_note, 200));
  perform public._audit(a.org_id, a.facility_id, 'asset_hold_released', a.id, left(h.severity || ', ' || replace(v_evidence, '_', ' ') || ': ' || v_note, 190));
end;
$$;

grant execute on function public.place_asset_hold(uuid, text, text, boolean), public.release_asset_hold(uuid, text) to authenticated;
revoke all on function public.place_asset_hold(uuid, text, text, boolean), public.release_asset_hold(uuid, text) from public, anon;
