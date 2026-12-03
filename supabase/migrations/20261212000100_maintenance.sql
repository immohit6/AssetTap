-- AssetTap Wave D / M3.7: maintenance and inspections (additive).
-- A manager gives an item a repeating inspection (for example "Radio battery check, every 30 days") with an optional checklist.
-- Recording an inspection is permanent (append-only). A pass moves the next due date forward by whole calendar days in the
-- facility's time zone; a fail makes it due immediately and sends an available item to the faulty list. A plan can also stop
-- an overdue item from being collected (staff are told to see a manager; returns and hand-overs always work). Due alerts
-- reuse the notification outbox and stay off until a facility turns alerts on.

alter table public.asset_events drop constraint asset_events_type_check;
alter table public.asset_events add constraint asset_events_type_check check (type in (
  'created', 'updated', 'collected', 'returned', 'fault_reported', 'fault_resolved', 'retired', 'qr_rotated',
  'transfer_requested', 'transferred', 'transfer_declined', 'transfer_cancelled', 'transfer_expired', 'missing', 'recovered',
  'inspection_passed', 'inspection_failed'));

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed'));

alter table public.notification_prefs drop constraint notification_prefs_kind_check;
alter table public.notification_prefs add constraint notification_prefs_kind_check check (kind in ('overdue', 'fault', 'maintenance'));
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due'));

create table public.maintenance_plans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  asset_id uuid not null,
  title text not null check (char_length(title) between 1 and 80 and title !~ '[[:cntrl:]]'),
  interval_days integer not null check (interval_days between 1 and 730),
  checklist jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 20),
  block_collect boolean not null default false,
  active boolean not null default true,
  next_due_at timestamptz not null,
  last_done_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (asset_id, facility_id) references public.assets (id, facility_id)
);
create index maintenance_plans_asset_fk on public.maintenance_plans (asset_id, facility_id);
create index maintenance_plans_due on public.maintenance_plans (facility_id, next_due_at) where active;
create index maintenance_plans_org_fk on public.maintenance_plans (org_id);
alter table public.maintenance_plans enable row level security;
create policy maintenance_plans_select on public.maintenance_plans for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
grant select on public.maintenance_plans to authenticated;

create table public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  facility_id uuid not null,
  plan_id uuid not null references public.maintenance_plans (id),
  asset_id uuid not null,
  result text not null check (result in ('pass', 'fail')),
  checklist_results jsonb not null default '[]'::jsonb,
  note text check (note is null or char_length(note) <= 200),
  done_by uuid,
  done_at timestamptz not null default now(),
  foreign key (asset_id, facility_id) references public.assets (id, facility_id)
);
create index maintenance_records_plan_fk on public.maintenance_records (plan_id, done_at desc);
create index maintenance_records_asset_fk on public.maintenance_records (asset_id, facility_id);
create index maintenance_records_org_fk on public.maintenance_records (org_id);
alter table public.maintenance_records enable row level security;
create policy maintenance_records_select on public.maintenance_records for select to authenticated
  using (org_id in (select public.orgs_with_permission('view')) or facility_id in (select public.facilities_with_permission('view')));
grant select on public.maintenance_records to authenticated;

create function public.maintenance_records_immutable() returns trigger
language plpgsql
set search_path = pg_temp
as $$
begin
  raise exception 'maintenance_records is append-only' using errcode = '42501';
end;
$$;
create trigger maintenance_records_no_update_delete before update or delete on public.maintenance_records
  for each row execute function public.maintenance_records_immutable();
create trigger maintenance_records_no_truncate before truncate on public.maintenance_records
  for each statement execute function public.maintenance_records_immutable();
revoke all on function public.maintenance_records_immutable() from public, anon, authenticated, service_role;

-- Whole calendar days in a time zone (a "30 day" gap keeps the same local clock time across daylight saving).
create function public._add_local_days(p_tz text, p_from timestamptz, p_days integer) returns timestamptz
language sql stable
set search_path = pg_temp
as $$ select ((p_from at time zone p_tz) + make_interval(days => p_days)) at time zone p_tz $$;

create function public._inspection_blocked(p_asset uuid, p_now timestamptz) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.maintenance_plans where asset_id = p_asset and active and block_collect and next_due_at <= p_now)
$$;
revoke all on function public._add_local_days(text, timestamptz, integer), public._inspection_blocked(uuid, timestamptz)
  from public, anon, authenticated, service_role;

-- p_checklist: ["Battery holds charge", "Screen clean", ...] (up to 20 lines of up to 120 characters). p_first_due: when the first
-- inspection is due (default: one interval from now).
create function public.create_maintenance_plan(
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
  perform public._require_permission(v_asset.org_id, v_asset.facility_id, 'manage_assets');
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

-- p_ticks: one true/false per checklist item, in order. A pass needs every item ticked.
create function public.record_inspection(p_plan_id uuid, p_result text, p_ticks jsonb default '[]'::jsonb, p_note text default null) returns void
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
  perform public._require_permission(v_plan.org_id, v_plan.facility_id, 'manage_assets');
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

create function public.set_maintenance_plan_active(p_plan_id uuid, p_active boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_plan public.maintenance_plans;
begin
  select * into v_plan from public.maintenance_plans where id = p_plan_id;
  perform public._require_permission(v_plan.org_id, v_plan.facility_id, 'manage_assets');
  update public.maintenance_plans set active = coalesce(p_active, false) where id = v_plan.id;
  perform public._audit(v_plan.org_id, v_plan.facility_id, 'maintenance_plan_changed', v_plan.id,
    left(v_plan.title, 80) || case when coalesce(p_active, false) then ': resumed' else ': paused' end);
end;
$$;
revoke all on function public.create_maintenance_plan(uuid, text, integer, jsonb, boolean, timestamptz), public.record_inspection(uuid, text, jsonb, text),
  public.set_maintenance_plan_active(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.create_maintenance_plan(uuid, text, integer, jsonb, boolean, timestamptz), public.record_inspection(uuid, text, jsonb, text),
  public.set_maintenance_plan_active(uuid, boolean) to authenticated;

create or replace function public.set_notification_pref(p_kind text, p_enabled boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_kind not in ('overdue', 'fault', 'maintenance') then raise exception 'Unknown kind of notification'; end if;
  insert into public.notification_prefs (user_id, kind, enabled) values (v_user, p_kind, coalesce(p_enabled, true))
    on conflict (user_id, kind) do update set enabled = excluded.enabled;
end;
$$;

-- Staff collecting: an overdue inspection that is set to block collection stops a collect (see _inspection_blocked).
create or replace function public.perform_asset_action(
  p_action text,
  p_employee_ref text,
  p_pin_hash text,
  p_idempotency_key text,
  p_source_key text,
  p_qr_token text default null,
  p_kiosk_id uuid default null,
  p_asset_id uuid default null,
  p_note text default null,
  p_to_ref text default null
) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_kiosk public.kiosks;
  v_asset public.assets;
  v_fac public.facilities;
  v_staff public.staff;
  v_person public.people;
  v_open public.custody;
  v_existing public.asset_events;
  v_source text;
  v_emp text := lower(btrim(coalesce(p_employee_ref, '')));
  v_blocked jsonb;
  v_state text;
  v_result jsonb;
  v_event_type text;
  v_constraint text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
  v_expected_type text;
  v_tr public.transfers;
begin
  if p_action is null or p_action not in ('lookup', 'collect', 'return', 'report_fault', 'offer_transfer', 'accept_transfer', 'decline_transfer', 'cancel_transfer') then
    return public._fail('bad_request', 'Unknown action.');
  end if;
  if v_emp !~ '^[a-z0-9][a-z0-9._/#-]{0,39}$' or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if (p_qr_token is null) = (p_kiosk_id is null) then
    return public._fail('bad_request', 'Invalid request.');
  end if;
  if p_action <> 'lookup' and (p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128) then
    return public._fail('bad_request', 'Invalid request.');
  end if;

  if p_qr_token is not null then
    select * into v_asset from public.assets where qr_token = p_qr_token;
    if v_asset.id is null then
      return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
    end if;
    v_source := 'src:' || left(coalesce(nullif(p_source_key, ''), 'unknown'), 128);
  else
    select * into v_kiosk from public.kiosks
      where id = p_kiosk_id and revoked_at is null and token_hash is not null;
    if v_kiosk.id is null then
      return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.');
    end if;
    v_source := 'kiosk:' || v_kiosk.id::text;
    if p_action <> 'lookup' then
      select * into v_asset from public.assets where id = p_asset_id and facility_id = v_kiosk.facility_id;
      if v_asset.id is null then return public._fail('bad_request', 'Item not found.'); end if;
    end if;
  end if;

  select * into v_fac from public.facilities
    where id = coalesce(v_asset.facility_id, v_kiosk.facility_id);

  -- Serialise attempts per source, then per ID (always in that order), so parallel guesses cannot slip past a counter
  -- and one slow person never holds up the rest of the facility.
  perform pg_advisory_xact_lock(hashtextextended('assettap:src:' || v_fac.id::text || ':' || v_source, 0));
  perform pg_advisory_xact_lock(hashtextextended('assettap:id:' || v_fac.id::text || ':' || v_emp, 0));
  v_now := clock_timestamp();

  if random() < 0.02 then
    delete from public.pin_attempts where id in (
      select id from public.pin_attempts where created_at < v_now - interval '30 days'
      order by id limit 500 for update skip locked);
  end if;

  v_blocked := public._signin_blocked(v_fac.id, v_source, v_emp, v_now);
  if v_blocked is not null then return v_blocked; end if;

  select p.* into v_person from public.people p
    join public.staff s on s.person_id = p.id and s.facility_id = v_fac.id and s.active
    where p.org_id = v_fac.org_id and lower(p.employee_ref) = v_emp;
  if v_person.id is null or v_person.credential_state <> 'active' or v_person.pin_hash is distinct from p_pin_hash then
    insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, false, v_emp);
    return public._fail('invalid_pin', 'That ID or PIN didn''t work. Check both and try again. If you haven''t set up a PIN yet, use "Set up my PIN".');
  end if;
  select * into v_staff from public.staff where person_id = v_person.id and facility_id = v_fac.id and active;
  insert into public.pin_attempts (facility_id, source_key, success, subject) values (v_fac.id, v_source, true, v_emp);

  if p_action = 'lookup' and p_kiosk_id is not null then
    return jsonb_build_object(
      'ok', true, 'action', 'lookup', 'staff_name', v_staff.display_name, 'facility_name', v_fac.name,
      'timezone', v_fac.timezone,
      'held', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
                                            'short_code', a.short_code, 'checked_out_at', c.checked_out_at)
                         order by c.checked_out_at)
        from public.custody c join public.assets a on a.id = c.asset_id
        where c.staff_id = v_staff.id and c.returned_at is null), '[]'::jsonb),
      'available', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'category', a.category,
                                            'short_code', a.short_code) order by a.name)
        from public.assets a where a.facility_id = v_fac.id and a.status = 'available'
          and not public._inspection_blocked(a.id, v_now)), '[]'::jsonb),
      'incoming', coalesce((
        select jsonb_agg(jsonb_build_object('transfer_id', t.id, 'asset_id', a.id, 'name', a.name, 'short_code', a.short_code,
                                            'from_name', fs.display_name, 'expires_at', t.expires_at) order by t.requested_at)
        from public.transfers t join public.assets a on a.id = t.asset_id join public.staff fs on fs.id = t.from_staff_id
        where t.to_staff_id = v_staff.id and t.status = 'pending' and t.expires_at > v_now), '[]'::jsonb),
      'outgoing', coalesce((
        select jsonb_agg(jsonb_build_object('transfer_id', t.id, 'asset_id', a.id, 'name', a.name, 'short_code', a.short_code,
                                            'to_name', ts.display_name, 'expires_at', t.expires_at) order by t.requested_at)
        from public.transfers t join public.assets a on a.id = t.asset_id join public.staff ts on ts.id = t.to_staff_id
        where t.from_staff_id = v_staff.id and t.status = 'pending' and t.expires_at > v_now), '[]'::jsonb));
  end if;

  if p_action = 'lookup' then
    select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
    select * into v_tr from public.transfers where asset_id = v_asset.id and status = 'pending' and expires_at > v_now;
    v_state := case
      when v_asset.status = 'retired' then 'retired'
      when v_asset.status = 'missing' then 'missing'
      when v_asset.status = 'faulty' then 'faulty'
      when v_asset.status = 'checked_out' and v_tr.id is not null and v_tr.to_staff_id = v_staff.id then 'transfer_offered_to_you'
      when v_asset.status = 'checked_out' and v_open.staff_id = v_staff.id then 'held_by_you'
      when v_asset.status = 'checked_out' then 'held_by_other'
      when v_asset.status = 'available' and public._inspection_blocked(v_asset.id, v_now) then 'inspection_due'
      else 'available' end;
    return jsonb_build_object(
      'ok', true, 'action', 'lookup', 'staff_name', v_staff.display_name, 'state', v_state,
      'facility_name', v_fac.name, 'timezone', v_fac.timezone,
      'asset', jsonb_build_object('id', v_asset.id, 'name', v_asset.name, 'short_code', v_asset.short_code),
      'transfer', case
        when v_tr.id is null then null
        when v_tr.to_staff_id = v_staff.id then jsonb_build_object('id', v_tr.id, 'direction', 'incoming', 'expires_at', v_tr.expires_at,
          'other_name', (select display_name from public.staff where id = v_tr.from_staff_id))
        when v_tr.from_staff_id = v_staff.id then jsonb_build_object('id', v_tr.id, 'direction', 'outgoing', 'expires_at', v_tr.expires_at,
          'other_name', (select display_name from public.staff where id = v_tr.to_staff_id))
        else null end);
  end if;

  select * into v_asset from public.assets
    where id = v_asset.id and (p_qr_token is null or qr_token = p_qr_token) for update;
  if v_asset.id is null then
    return public._fail('label_invalid', 'This label is no longer valid. Ask a manager for a new one.');
  end if;

  v_expected_type := case p_action when 'collect' then 'collected' when 'return' then 'returned' when 'report_fault' then 'fault_reported'
    when 'offer_transfer' then 'transfer_requested' when 'accept_transfer' then 'transferred'
    when 'decline_transfer' then 'transfer_declined' else 'transfer_cancelled' end;
  select * into v_existing from public.asset_events
    where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id
       and v_existing.type = v_expected_type and v_existing.response is not null then
      return v_existing.response || jsonb_build_object('staff_name', v_staff.display_name);   -- the name is joined in at read time
    end if;
    return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
  end if;

  select * into v_open from public.custody where asset_id = v_asset.id and returned_at is null;
  v_now := greatest(v_now, coalesce(v_open.checked_out_at, v_now));
  perform public._expire_pending_transfers(v_asset.id, v_now);       -- hand-overs nobody answered in time end here, under the asset lock

  begin
    if p_action in ('offer_transfer', 'accept_transfer', 'decline_transfer', 'cancel_transfer') then
      return public._transfer_step(p_action, v_fac, v_asset, v_staff, v_open, p_to_ref, v_kiosk.id, p_idempotency_key, v_note, v_now);
    end if;
    if p_action = 'collect' then
      if v_asset.status = 'retired' then
        return public._fail('retired', 'This item has been retired.');
      elsif v_asset.status = 'faulty' then
        return public._fail('faulty', 'This item is reported faulty and can''t be collected until a manager clears it.');
      elsif v_asset.status = 'missing' then
        return public._fail('missing', 'This item is reported missing. If you have found it, please tell a manager.');
      elsif v_asset.status = 'checked_out' then
        if v_open.staff_id = v_staff.id then
          return public._fail('already_yours', 'You already have this item.');
        end if;
        return public._fail('already_collected', 'Someone else has already collected this item.');
      end if;
      if public._inspection_blocked(v_asset.id, v_now) then
        return public._fail('inspection_due', 'This item is overdue for a safety check and can''t be collected until a manager records it. Please tell a manager.');
      end if;
      insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, due_at)
        values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_now, public._compute_due_at(v_asset.facility_id, v_now));
      update public.assets set status = 'checked_out', updated_at = v_now where id = v_asset.id;
      v_event_type := 'collected';

    elsif p_action = 'return' then
      if v_asset.status <> 'checked_out' or v_open.staff_id is distinct from v_staff.id then
        return public._fail('not_holder', 'You are not holding this item, so you can''t return it.');
      end if;
      perform public._end_pending_transfer(v_asset.id, 'cancelled', 'system', null, v_now);
      update public.custody set returned_at = v_now where id = v_open.id;
      update public.assets set status = 'available', updated_at = v_now where id = v_asset.id;
      v_event_type := 'returned';

    else
      if v_asset.status = 'retired' then
        return public._fail('retired', 'This item has been retired.');
      elsif v_asset.status = 'faulty' then
        return public._fail('already_faulty', 'This item has already been reported faulty.');
      elsif v_asset.status = 'missing' then
        return public._fail('missing', 'This item is reported missing. If you have found it, please tell a manager.');
      elsif v_asset.status = 'checked_out' then
        if v_open.staff_id is distinct from v_staff.id then
          return public._fail('checked_out_other', 'This item is checked out. Ask the person holding it, or a manager.');
        end if;
        perform public._end_pending_transfer(v_asset.id, 'cancelled', 'system', null, v_now);
        update public.custody set returned_at = v_now where id = v_open.id;
        insert into public.asset_events (org_id, facility_id, asset_id, staff_id, kiosk_id, type, note)
          values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_kiosk.id, 'returned',
                  'Returned with fault report');
      end if;
      update public.assets set status = 'faulty', updated_at = v_now where id = v_asset.id;
      v_event_type := 'fault_reported';
    end if;

    v_result := jsonb_build_object(
      'ok', true, 'action', p_action, 'at', v_now, 'timezone', v_fac.timezone,
      'facility_name', v_fac.name, 'staff_name', v_staff.display_name,
      'asset', jsonb_build_object('id', v_asset.id, 'name', v_asset.name, 'short_code', v_asset.short_code));

    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, kiosk_id, type, note,
                                     idempotency_key, response, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_staff.id, v_kiosk.id, v_event_type,
              v_note, p_idempotency_key, v_result - 'staff_name', v_now);   -- names are not written into the permanent record
    return v_result;

  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'transfers_one_pending_per_asset' then
      return public._fail('transfer_pending', 'A hand-over for this item is already waiting.');
    end if;
    if v_constraint = 'custody_one_open_per_asset' then
      return public._fail('already_collected', 'Someone else has already collected this item.');
    end if;
    if v_constraint = 'asset_events_facility_id_idempotency_key_key' then
      select * into v_existing from public.asset_events
        where facility_id = v_fac.id and idempotency_key = p_idempotency_key;
      if v_existing.staff_id = v_staff.id and v_existing.asset_id = v_asset.id
         and v_existing.type = v_expected_type and v_existing.response is not null then
        return v_existing.response || jsonb_build_object('staff_name', v_staff.display_name);   -- the name is joined in at read time
      end if;
      return public._fail('idempotency_conflict', 'This request key was already used. Please try again.');
    end if;
    raise;
  end;
end;
$$;

-- Due alerts for inspections (one per plan per due date per person).
create or replace function public.sweep_alerts(p_now timestamptz default now()) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_n integer;
  v_overdue integer := 0;
  v_escalated integer := 0;
  v_faults integer := 0;
  v_maint integer := 0;
begin
  for r in
    select c.id as custody_id, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone,
           coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) as due_at, f.grace_minutes, f.escalate_after_minutes
      from public.custody c
      join public.assets a on a.id = c.asset_id
      join public.facilities f on f.id = c.facility_id
     where c.returned_at is null and a.status = 'checked_out' and f.alerts_enabled
       and p_now > coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) + make_interval(mins => f.grace_minutes)
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'overdue_manager', 'overdue:' || r.custody_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                'due_at', r.due_at, 'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'overdue', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_overdue := v_overdue + v_n;

    if p_now > r.due_at + make_interval(mins => r.grace_minutes + r.escalate_after_minutes) then
      insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
        select r.org_id, r.facility_id, 'overdue_owner', 'overdue-escalated:' || r.custody_id, x.rcpt_user_id, x.rcpt_email,
               jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                  'due_at', r.due_at, 'minutes_overdue', floor(extract(epoch from (p_now - r.due_at)) / 60)), p_now
          from public._alert_recipients(r.org_id, r.facility_id, 'overdue', true) x
        on conflict (dedupe_key, recipient_user_id) do nothing;
      get diagnostics v_n = row_count; v_escalated := v_escalated + v_n;
    end if;
  end loop;

  for r in
    select e.id as event_id, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone, e.created_at
      from public.asset_events e
      join public.assets a on a.id = e.asset_id
      join public.facilities f on f.id = e.facility_id
     where e.type = 'fault_reported' and f.alerts_enabled and e.created_at <= p_now and e.created_at > p_now - interval '24 hours'
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'fault', 'fault:' || r.event_id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone, 'reported_at', r.created_at), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'fault', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_faults := v_faults + v_n;
  end loop;

  for r in
    select mp.id as plan_id, mp.title, mp.next_due_at, a.id as asset_id, a.name as asset_name, f.id as facility_id, f.org_id, f.name as facility_name, f.timezone
      from public.maintenance_plans mp
      join public.assets a on a.id = mp.asset_id
      join public.facilities f on f.id = mp.facility_id
     where mp.active and a.status <> 'retired' and f.alerts_enabled and mp.next_due_at <= p_now
  loop
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select r.org_id, r.facility_id, 'maintenance_due', 'maintenance:' || r.plan_id || ':' || to_char(r.next_due_at at time zone 'UTC', 'YYYYMMDD"T"HH24MISS'), x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', r.asset_id, 'asset_name', r.asset_name, 'facility_name', r.facility_name, 'timezone', r.timezone,
                                'plan_title', r.title, 'due_at', r.next_due_at), p_now
        from public._alert_recipients(r.org_id, r.facility_id, 'maintenance', false) x
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_maint := v_maint + v_n;
  end loop;

  return jsonb_build_object('overdue', v_overdue, 'escalated', v_escalated, 'faults', v_faults, 'maintenance', v_maint);
end;
$$;
