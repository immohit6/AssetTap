-- Shift handover (new features brief, feature 4).
--  * A handover is the change from one shift to the next at a facility, identified by the moment the incoming shift
--    starts. The record is created when someone first confirms it or when the reminder/escalation pass reaches it.
--  * Both sides confirm digitally: the outgoing and the incoming nurse. Staff confirm on the shared tablet with their
--    ID and PIN (through perform_asset_action); signed-in managers confirm on the dashboard. Each confirmation keeps
--    a short note and a snapshot of the equipment counts at that moment. Confirmations are append-only.
--  * A reminder goes to managers before the change; if the handover is not confirmed by both sides some minutes
--    after the change, it is escalated. Each is sent once (recorded, append-only, and de-duplicated in the outbox).
--    The escalation record (handover_escalations) is the trail for automatic actions; the audit log keeps signed-in people's actions.
--  * handover_board returns everything the AM/PM/Night dashboard needs for one shift.
-- Additive only.

alter table public.facilities add column handover_reminder_minutes integer not null default 30
  check (handover_reminder_minutes between 0 and 240);
alter table public.facilities add column handover_escalate_minutes integer not null default 30
  check (handover_escalate_minutes between 5 and 480);

create table public.shift_handovers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  facility_id uuid not null references public.facilities(id) on delete cascade,
  outgoing_shift text not null check (char_length(outgoing_shift) between 1 and 40),
  incoming_shift text not null check (char_length(incoming_shift) between 1 and 40),
  change_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (facility_id, change_at)
);
alter table public.shift_handovers enable row level security;

create table public.handover_confirmations (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.shift_handovers(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  facility_id uuid not null references public.facilities(id) on delete cascade,
  side text not null check (side in ('outgoing', 'incoming')),
  staff_id uuid references public.staff(id) on delete cascade,
  user_id uuid,
  confirmer_name text not null check (char_length(confirmer_name) between 1 and 120),
  note text check (note is null or char_length(note) <= 500),
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check ((staff_id is null) <> (user_id is null)),
  unique (handover_id, side)
);
alter table public.handover_confirmations enable row level security;

create table public.handover_escalations (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.shift_handovers(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('reminder', 'escalation')),
  recipients integer not null default 0,
  created_at timestamptz not null default now(),
  unique (handover_id, kind)
);
alter table public.handover_escalations enable row level security;

create index shift_handovers_org on public.shift_handovers (org_id);
create index handover_confirmations_org on public.handover_confirmations (org_id);
create index handover_confirmations_facility on public.handover_confirmations (facility_id, created_at);
create index handover_confirmations_staff on public.handover_confirmations (staff_id) where staff_id is not null;
create index handover_escalations_org on public.handover_escalations (org_id);

-- No app role reads or writes these tables directly; everything goes through the functions below.
revoke all on public.shift_handovers, public.handover_confirmations, public.handover_escalations from public, anon, authenticated, service_role;

create function public._handover_immutable() returns trigger
language plpgsql set search_path = pg_temp as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end;
$$;
revoke all on function public._handover_immutable() from public, anon, authenticated, service_role;
create trigger handover_confirmations_append_only before update or delete on public.handover_confirmations
  for each row execute function public._handover_immutable();
create trigger handover_escalations_append_only before update or delete on public.handover_escalations
  for each row execute function public._handover_immutable();
create trigger shift_handovers_append_only before update or delete on public.shift_handovers
  for each row execute function public._handover_immutable();
create trigger handover_confirmations_no_truncate before truncate on public.handover_confirmations
  for each statement execute function public._handover_immutable();
create trigger handover_escalations_no_truncate before truncate on public.handover_escalations
  for each statement execute function public._handover_immutable();
create trigger shift_handovers_no_truncate before truncate on public.shift_handovers
  for each statement execute function public._handover_immutable();

-- Every shift change around a moment: the incoming shift instance, and the outgoing one (the shift running when the
-- incoming one starts, which started earlier; with an overlap it ends a little later).
create function public._handover_changes(p_facility uuid, p_at timestamptz)
returns table (outgoing_shift text, incoming_shift text, change_at timestamptz, outgoing_ends_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select o.name, i.name, i.starts_at, o.ends_at
    from public._shift_instances(p_facility, p_at) i
    cross join lateral (
      select x.name, x.ends_at from public._shift_instances(p_facility, p_at) x
       where x.starts_at < i.starts_at and x.ends_at >= i.starts_at and x.name <> i.name
       order by x.starts_at desc limit 1) o;
$$;
revoke all on function public._handover_changes(uuid, timestamptz) from public, anon, authenticated, service_role;

-- The handover a person is confirming "now": the change nearest to p_at, if p_at is between an hour before it and
-- four hours after it. Nothing otherwise (so a handover cannot be confirmed in the middle of a shift).
create function public._current_handover(p_facility uuid, p_at timestamptz)
returns table (outgoing_shift text, incoming_shift text, change_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.outgoing_shift, c.incoming_shift, c.change_at from public._handover_changes(p_facility, p_at) c
   where p_at between c.change_at - interval '60 minutes' and c.change_at + interval '4 hours'
   order by abs(extract(epoch from (c.change_at - p_at))) limit 1;
$$;
revoke all on function public._current_handover(uuid, timestamptz) from public, anon, authenticated, service_role;

create function public._handover_row(p_facility uuid, p_outgoing text, p_incoming text, p_change timestamptz)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  insert into public.shift_handovers (org_id, facility_id, outgoing_shift, incoming_shift, change_at)
    select f.org_id, f.id, p_outgoing, p_incoming, p_change from public.facilities f where f.id = p_facility
  on conflict (facility_id, change_at) do nothing returning id into v_id;
  if v_id is null then select h.id into v_id from public.shift_handovers h where h.facility_id = p_facility and h.change_at = p_change; end if;
  return v_id;
end;
$$;
revoke all on function public._handover_row(uuid, text, text, timestamptz) from public, anon, authenticated, service_role;

-- Equipment counts at a facility right now (for the snapshot kept with a confirmation).
create function public._handover_snapshot(p_facility uuid, p_outgoing text, p_at timestamptz)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'available', count(*) filter (where a.status = 'available'),
    'out', count(*) filter (where a.status = 'checked_out'),
    'faulty', count(*) filter (where a.status in ('faulty', 'needs_repair', 'out_of_service')),
    'missing', count(*) filter (where a.status = 'missing'),
    'overdue', (select count(*) from public.custody c where c.facility_id = p_facility and c.returned_at is null and c.due_at < p_at),
    'held_by_outgoing', (select count(*) from public.custody c where c.facility_id = p_facility and c.returned_at is null and c.shift_name = p_outgoing))
    from public.assets a where a.facility_id = p_facility and a.status <> 'retired';
$$;
revoke all on function public._handover_snapshot(uuid, text, timestamptz) from public, anon, authenticated, service_role;

-- Record one side's confirmation of the current handover. Shared by the manager and staff paths.
create function public._handover_confirm(p_facility uuid, p_side text, p_staff uuid, p_user uuid, p_name text, p_note text, p_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  h record;
  v_id uuid;
  v_fac public.facilities;
  v_note text := nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[\u0000-\u001f\u007f]+', ' ', 'g')), 500), '');
begin
  if p_side is null or p_side not in ('outgoing', 'incoming') then raise exception 'Choose outgoing or incoming'; end if;
  select * into v_fac from public.facilities where id = p_facility;
  select * into h from public._current_handover(p_facility, p_at);
  if h.change_at is null then raise exception 'There is no shift handover at the moment'; end if;
  v_id := public._handover_row(p_facility, h.outgoing_shift, h.incoming_shift, h.change_at);
  perform 1 from public.shift_handovers where id = v_id for update;
  if exists (select 1 from public.handover_confirmations where handover_id = v_id and side = p_side) then
    raise exception 'The % side of this handover has already been confirmed', p_side;
  end if;
  insert into public.handover_confirmations (handover_id, org_id, facility_id, side, staff_id, user_id, confirmer_name, note, snapshot)
    values (v_id, v_fac.org_id, v_fac.id, p_side, p_staff, p_user, left(btrim(p_name), 120), v_note,
            public._handover_snapshot(p_facility, h.outgoing_shift, p_at));
  -- The audit log records signed-in people; a tablet confirmation is recorded (with the staff member) in handover_confirmations itself.
  if p_user is not null then
    perform public._audit(v_fac.org_id, v_fac.id, 'handover_confirmed', v_id,
      left(h.outgoing_shift || ' to ' || h.incoming_shift || ': ' || p_side || ' side confirmed', 300));
  end if;
  return jsonb_build_object('ok', true, 'handover_id', v_id, 'side', p_side, 'outgoing_shift', h.outgoing_shift,
                            'incoming_shift', h.incoming_shift, 'change_at', h.change_at);
end;
$$;
revoke all on function public._handover_confirm(uuid, text, uuid, uuid, text, text, timestamptz) from public, anon, authenticated, service_role;

-- Signed-in staff (anyone who can view the facility) confirm on the dashboard.
create function public.handover_confirm(p_facility uuid, p_side text, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_user uuid := (select auth.uid());
  v_name text;
begin
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'view');
  select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), split_part(u.email::text, '@', 1)) into v_name
    from auth.users u where u.id = v_user;
  return public._handover_confirm(p_facility, p_side, null, v_user, coalesce(v_name, 'Manager'), p_note, now());
end;
$$;
revoke all on function public.handover_confirm(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.handover_confirm(uuid, text, text) to authenticated;

create function public.set_handover_settings(p_facility uuid, p_reminder_minutes integer, p_escalate_minutes integer)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_reminder_minutes is null or p_reminder_minutes not between 0 and 240 then raise exception 'The reminder must be between 0 and 240 minutes before the change'; end if;
  if p_escalate_minutes is null or p_escalate_minutes not between 5 and 480 then raise exception 'Escalation must be between 5 and 480 minutes after the change'; end if;
  update public.facilities set handover_reminder_minutes = p_reminder_minutes, handover_escalate_minutes = p_escalate_minutes where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'handover_settings_changed', v_fac.id,
    'reminder ' || p_reminder_minutes || ' min before, escalate ' || p_escalate_minutes || ' min after');
end;
$$;
revoke all on function public.set_handover_settings(uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_handover_settings(uuid, integer, integer) to authenticated;

-- Everything the dashboard shows for one shift (p_shift: a shift name; null means the shift running now).
create function public.handover_board(p_facility uuid, p_shift text default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_now timestamptz := now();
  sel record;
  chg record;
  v_h public.shift_handovers;
  v_assets jsonb;
begin
  select * into v_fac from public.facilities where id = p_facility;
  if v_fac.id is null then raise exception 'Facility not found'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'view');

  -- The selected shift's occurrence: running now (latest start), else the one that ended most recently within 4 hours, else the next.
  select i.* into sel from public._shift_instances(p_facility, v_now) i
   where (p_shift is null or i.name = p_shift) and i.starts_at <= v_now and v_now < i.ends_at order by i.starts_at desc limit 1;
  if sel.name is null and p_shift is not null then
    select i.* into sel from public._shift_instances(p_facility, v_now) i
     where i.name = p_shift and i.ends_at <= v_now and i.ends_at > v_now - interval '4 hours' order by i.ends_at desc limit 1;
    if sel.name is null then
      select i.* into sel from public._shift_instances(p_facility, v_now) i where i.name = p_shift and i.starts_at > v_now order by i.starts_at limit 1;
    end if;
  end if;

  -- The handover at the end of the selected shift: the next shift that starts during it.
  if sel.name is not null then
    select c.* into chg from public._handover_changes(p_facility, v_now) c
     where c.outgoing_shift = sel.name and c.change_at > sel.starts_at and c.change_at <= sel.ends_at order by c.change_at limit 1;
    if chg.change_at is not null then
      select * into v_h from public.shift_handovers h where h.facility_id = p_facility and h.change_at = chg.change_at;
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'name', a.name, 'category', a.category, 'short_code', a.short_code,
           'state', case when a.status = 'checked_out' and c.due_at < v_now then 'overdue'
                         when a.status = 'checked_out' then 'out'
                         when a.status in ('faulty', 'needs_repair', 'out_of_service') then 'faulty'
                         when a.status = 'missing' then 'missing'
                         when a.status = 'available' then 'available' else 'other' end,
           'holder', s.display_name, 'shift', c.shift_name, 'due_at', c.due_at) order by a.name), '[]'::jsonb)
    into v_assets
    from public.assets a
    left join public.custody c on c.asset_id = a.id and c.returned_at is null
    left join public.staff s on s.id = c.staff_id
   where a.facility_id = p_facility and a.status <> 'retired';

  return jsonb_build_object(
    'generated_at', v_now,
    'timezone', v_fac.timezone,
    'settings', jsonb_build_object('reminder_minutes', v_fac.handover_reminder_minutes, 'escalate_minutes', v_fac.handover_escalate_minutes),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('name', s.name, 'starts_at', to_char(s.starts_at, 'HH24:MI'), 'ends_at', to_char(s.ends_at, 'HH24:MI')) order by s.starts_at)
                          from public.shifts s where s.facility_id = p_facility), '[]'::jsonb),
    'selected', case when sel.name is null then null else jsonb_build_object(
      'name', sel.name, 'starts_at', sel.starts_at, 'ends_at', sel.ends_at,
      'status', case when sel.starts_at > v_now then 'upcoming' when sel.ends_at <= v_now then 'ended' else 'running' end,
      'collected', (select count(*) from public.custody c where c.facility_id = p_facility and c.shift_name = sel.name
                       and c.checked_out_at >= sel.starts_at and c.checked_out_at < sel.ends_at),
      'returned', (select count(*) from public.custody c where c.facility_id = p_facility and c.shift_name = sel.name
                       and c.checked_out_at >= sel.starts_at and c.checked_out_at < sel.ends_at and c.returned_at is not null),
      'still_out', (select count(*) from public.custody c where c.facility_id = p_facility and c.shift_name = sel.name and c.returned_at is null)) end,
    'assets', v_assets,
    'handover', case when chg.change_at is null then null else jsonb_build_object(
      'id', v_h.id, 'outgoing_shift', chg.outgoing_shift, 'incoming_shift', chg.incoming_shift, 'change_at', chg.change_at,
      'outgoing_ends_at', chg.outgoing_ends_at,
      'can_confirm', exists (select 1 from public._current_handover(p_facility, v_now) x where x.change_at = chg.change_at),
      'confirmations', coalesce((select jsonb_agg(jsonb_build_object('side', k.side, 'name', k.confirmer_name, 'note', k.note, 'at', k.created_at,
                                                                   'on_tablet', k.staff_id is not null, 'snapshot', k.snapshot) order by k.created_at)
                                   from public.handover_confirmations k where k.handover_id = v_h.id), '[]'::jsonb),
      'reminded', exists (select 1 from public.handover_escalations e where e.handover_id = v_h.id and e.kind = 'reminder'),
      'escalated', exists (select 1 from public.handover_escalations e where e.handover_id = v_h.id and e.kind = 'escalation')) end,
    'history', coalesce((select jsonb_agg(x.j order by x.change_at desc) from (
        select h.change_at, jsonb_build_object('id', h.id, 'outgoing_shift', h.outgoing_shift, 'incoming_shift', h.incoming_shift, 'change_at', h.change_at,
               'confirmations', coalesce((select jsonb_agg(jsonb_build_object('side', k.side, 'name', k.confirmer_name, 'note', k.note, 'at', k.created_at,
                                                                            'on_tablet', k.staff_id is not null, 'snapshot', k.snapshot) order by k.created_at)
                                            from public.handover_confirmations k where k.handover_id = h.id), '[]'::jsonb),
               'escalated', exists (select 1 from public.handover_escalations e where e.handover_id = h.id and e.kind = 'escalation')) as j
          from public.shift_handovers h where h.facility_id = p_facility order by h.change_at desc limit 20) x), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.handover_board(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.handover_board(uuid, text) to authenticated;

-- Reminders and escalation. Safe to run as often as you like: each is recorded once per handover and queued once per person.
alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto', 'guest_access_ended',
                  'handover_reminder', 'handover_escalation'));

create function public.handover_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f record;
  c record;
  v_id uuid;
  v_n integer;
  v_rem integer := 0;
  v_esc integer := 0;
  v_confirmed integer;
begin
  for f in select * from public.facilities fa where fa.alerts_enabled and fa.archived_at is null
             and exists (select 1 from public.shifts s where s.facility_id = fa.id) loop
    for c in select * from public._handover_changes(f.id, p_now) x
              where x.change_at > p_now - interval '6 hours' and x.change_at <= p_now + make_interval(mins => f.handover_reminder_minutes) loop
      -- Reminder: from the reminder time until the change itself.
      if f.handover_reminder_minutes > 0 and p_now >= c.change_at - make_interval(mins => f.handover_reminder_minutes) and p_now < c.change_at then
        v_id := public._handover_row(f.id, c.outgoing_shift, c.incoming_shift, c.change_at);
        if not exists (select 1 from public.handover_escalations e where e.handover_id = v_id and e.kind = 'reminder') then
          insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
            select f.org_id, f.id, 'handover_reminder', 'handover-reminder:' || v_id, x.rcpt_user_id, x.rcpt_email,
                   jsonb_build_object('facility_name', f.name, 'timezone', f.timezone, 'outgoing_shift', c.outgoing_shift,
                                      'incoming_shift', c.incoming_shift, 'change_at', c.change_at), p_now
              from public._alert_recipients(f.org_id, f.id, 'handover', false) x
            on conflict (dedupe_key, recipient_user_id) do nothing;
          get diagnostics v_n = row_count;
          insert into public.handover_escalations (handover_id, org_id, kind, recipients) values (v_id, f.org_id, 'reminder', v_n)
            on conflict (handover_id, kind) do nothing;
          v_rem := v_rem + v_n;
        end if;
      end if;
      -- Escalation: the change passed some minutes ago and the handover is not confirmed by both sides.
      if p_now >= c.change_at + make_interval(mins => f.handover_escalate_minutes) then
        v_id := public._handover_row(f.id, c.outgoing_shift, c.incoming_shift, c.change_at);
        select count(*) into v_confirmed from public.handover_confirmations k where k.handover_id = v_id;
        if v_confirmed < 2 and not exists (select 1 from public.handover_escalations e where e.handover_id = v_id and e.kind = 'escalation') then
          insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
            select f.org_id, f.id, 'handover_escalation', 'handover-escalation:' || v_id, x.rcpt_user_id, x.rcpt_email,
                   jsonb_build_object('facility_name', f.name, 'timezone', f.timezone, 'outgoing_shift', c.outgoing_shift,
                                      'incoming_shift', c.incoming_shift, 'change_at', c.change_at,
                                      'missing_sides', (select coalesce(jsonb_agg(sd), '[]'::jsonb) from unnest(array['outgoing', 'incoming']) sd
                                                         where not exists (select 1 from public.handover_confirmations k where k.handover_id = v_id and k.side = sd)),
                                      'still_out', (select count(*) from public.custody cu where cu.facility_id = f.id and cu.returned_at is null and cu.shift_name = c.outgoing_shift)), p_now
              from public._alert_recipients(f.org_id, f.id, 'handover', false) x
            on conflict (dedupe_key, recipient_user_id) do nothing;
          get diagnostics v_n = row_count;
          insert into public.handover_escalations (handover_id, org_id, kind, recipients) values (v_id, f.org_id, 'escalation', v_n)
            on conflict (handover_id, kind) do nothing;
          v_esc := v_esc + 1;
        end if;
      end if;
    end loop;
  end loop;
  return jsonb_build_object('reminders', v_rem, 'escalations', v_esc);
end;
$$;
revoke all on function public.handover_sweep(timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.handover_sweep(timestamptz) to service_role;

-- Staff confirm on the shared tablet: the same staff entry point, action 'handover_confirm'. The ID and PIN are checked by
-- the normal tablet sign-in (lookup, with its rate limits); the side travels in p_shift_choice and the note in p_note.
create or replace function public.perform_asset_action(
  p_action text, p_employee_ref text, p_pin_hash text, p_idempotency_key text, p_source_key text,
  p_qr_token text default null, p_kiosk_id uuid default null, p_asset_id uuid default null, p_note text default null, p_to_ref text default null,
  p_shift_choice text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp
as $$
declare
  v_res jsonb;
  v_asset public.assets;
  v_due timestamptz;
  v_kiosk public.kiosks;
  v_staff public.staff;
begin
  if p_action = 'handover_confirm' then
    if p_kiosk_id is null or p_qr_token is not null then return public._fail('bad_request', 'Invalid request.'); end if;
    select * into v_kiosk from public.kiosks k where k.id = p_kiosk_id and k.revoked_at is null and k.token_hash is not null;
    if v_kiosk.id is null then return public._fail('kiosk_invalid', 'This tablet is not set up, or has been switched off. Ask a manager.'); end if;
    v_res := public._perform_asset_action_shift('lookup', p_employee_ref, p_pin_hash, null, p_source_key, null, p_kiosk_id, null, null, null);
    if not coalesce((v_res->>'ok')::boolean, false) then return v_res; end if;
    select s.* into v_staff from public.staff s join public.people p on p.id = s.person_id
     where s.facility_id = v_kiosk.facility_id and s.active and lower(p.employee_ref) = lower(btrim(p_employee_ref)) limit 1;
    if v_staff.id is null then return public._fail('invalid_pin', 'That ID or PIN didn''t work.'); end if;
    if coalesce(p_shift_choice, '') not in ('outgoing', 'incoming') then return public._fail('bad_request', 'Choose whether you are finishing or starting.'); end if;
    begin
      return public._handover_confirm(v_kiosk.facility_id, p_shift_choice, v_staff.id, null, v_staff.display_name, p_note, now())
             || jsonb_build_object('staff_name', v_staff.display_name);
    exception when others then
      -- our own messages (raise exception) are written for people; anything else gets a generic message
      return public._fail('handover_unavailable', case when sqlstate = 'P0001' then sqlerrm else 'The handover couldn''t be recorded. Please try again.' end);
    end;
  end if;

  if p_shift_choice is not null and char_length(p_shift_choice) > 60 then p_shift_choice := null; end if;
  perform set_config('assettap.shift_choice', coalesce(p_shift_choice, ''), true);
  v_res := public._perform_asset_action_shift(p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref);
  perform set_config('assettap.shift_choice', '', true);
  if coalesce((v_res->>'ok')::boolean, false) and p_action in ('lookup', 'collect') then
    select * into v_asset from public.assets a
     where a.id = coalesce(p_asset_id, (v_res->'asset'->>'id')::uuid)
        or (p_qr_token is not null and (a.qr_token = p_qr_token or a.short_code = upper(btrim(p_qr_token)))) limit 1;
    if p_action = 'lookup' then
      if v_asset.id is not null and v_res->>'state' = 'available' then
        v_res := v_res || jsonb_build_object('shift_options', public._shift_options(v_asset.facility_id, now()));
      elsif v_asset.id is null and p_kiosk_id is not null then
        v_res := v_res || jsonb_build_object('shift_options', public._shift_options((select k.facility_id from public.kiosks k where k.id = p_kiosk_id), now()));
        -- the tablet also offers the handover while one is under way
        v_res := v_res || jsonb_build_object('handover', (
          select jsonb_build_object('outgoing_shift', h.outgoing_shift, 'incoming_shift', h.incoming_shift, 'change_at', h.change_at,
                   'confirmed', coalesce((select jsonb_agg(k.side) from public.shift_handovers sh join public.handover_confirmations k on k.handover_id = sh.id
                                           where sh.facility_id = (select kk.facility_id from public.kiosks kk where kk.id = p_kiosk_id) and sh.change_at = h.change_at), '[]'::jsonb))
            from public._current_handover((select k.facility_id from public.kiosks k where k.id = p_kiosk_id), now()) h));
      end if;
    elsif v_asset.id is not null then
      select c.due_at into v_due from public.custody c where c.asset_id = v_asset.id and c.returned_at is null;
      v_res := v_res || jsonb_build_object('due_at', v_due);
    end if;
  end if;
  return v_res;
end;
$$;
revoke all on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.perform_asset_action(text, text, text, text, text, text, uuid, uuid, text, text, text) to service_role;
