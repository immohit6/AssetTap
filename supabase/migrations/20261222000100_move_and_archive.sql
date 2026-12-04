-- Moving an item to another facility, and archiving a facility (additive).
-- History is append-only and tied to the facility an item belongs to, so a move RETIRES the item at the old facility (history stays there)
-- and CREATES a new item at the destination with a new QR label. Archiving a facility retires its items, switches off its tablets,
-- deactivates its staff there and pauses its inspections; nothing is deleted.

alter table public.facilities add column archived_at timestamptz;

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed', 'note_redacted', 'asset_moved', 'facility_archived'));

-- Nothing new can be added to an archived facility, whatever route is used.
create function public._archived_block() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.facilities f where f.id = new.facility_id and f.archived_at is not null) then
    raise exception 'This facility has been archived, so nothing new can be added to it.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger assets_archived before insert on public.assets for each row execute function public._archived_block();
create trigger staff_archived before insert on public.staff for each row execute function public._archived_block();
create trigger kiosks_archived before insert on public.kiosks for each row execute function public._archived_block();

-- Archived facilities no longer count towards the plan limit, the plan page or the overview.
create or replace function public._billing_enforce() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_reason text;
  p public.plans;
  v_limit integer;
  v_count bigint;
  v_what text;
begin
  v_reason := public._billing_block_reason(new.org_id);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'P0001'; end if;
  select pl.* into p from public.org_billing b join public.plans pl on pl.key = b.plan_key where b.org_id = new.org_id;
  if p.key is null then return new; end if;   -- no billing row: pilot, unlimited
  if tg_table_name = 'assets' then
    v_limit := p.max_assets; v_what := 'items';
    select count(*) into v_count from public.assets where org_id = new.org_id and status <> 'retired';
  elsif tg_table_name = 'staff' then
    v_limit := p.max_staff; v_what := 'staff';
    select count(*) into v_count from public.staff where org_id = new.org_id and active;
  elsif tg_table_name = 'facilities' then
    v_limit := p.max_facilities; v_what := 'facilities';
    select count(*) into v_count from public.facilities where org_id = new.org_id and archived_at is null;
  else
    v_limit := p.max_kiosks; v_what := 'tablets';
    select count(*) into v_count from public.kiosks where org_id = new.org_id and revoked_at is null;
  end if;
  if v_limit is not null and v_count >= v_limit then
    raise exception 'Your % plan allows up to % %. Upgrade the plan to add more.', p.name, v_limit, v_what using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.get_billing_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  b public.org_billing;
  p public.plans;
begin
  perform public._require_permission(p_org, null, 'manage_billing');
  select * into b from public.org_billing where org_id = p_org;
  select * into p from public.plans where key = coalesce(b.plan_key, 'pilot');
  return jsonb_build_object(
    'plan_key', p.key, 'plan_name', p.name, 'status', coalesce(b.status, 'none'), 'interval', b.interval,
    'current_period_end', b.current_period_end, 'past_due_since', b.past_due_since,
    'blocked_reason', public._billing_block_reason(p_org),
    'limits', jsonb_build_object('facilities', p.max_facilities, 'assets', p.max_assets, 'staff', p.max_staff, 'kiosks', p.max_kiosks),
    'usage', jsonb_build_object(
      'facilities', (select count(*) from public.facilities where org_id = p_org and archived_at is null),
      'assets', (select count(*) from public.assets where org_id = p_org and status <> 'retired'),
      'staff', (select count(*) from public.staff where org_id = p_org and active),
      'kiosks', (select count(*) from public.kiosks where org_id = p_org and revoked_at is null)));
end;
$$;

create or replace function public.org_overview(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if p_org not in (select public.my_orgs()) then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row order by row ->> 'name') from (
      select jsonb_build_object(
        'facility_id', f.id, 'name', f.name, 'timezone', f.timezone,
        'available', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'available'),
        'checked_out', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'checked_out'),
        'faulty', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'faulty'),
        'missing', (select count(*) from public.assets a where a.facility_id = f.id and a.status = 'missing'),
        'overdue', (select count(*) from public.custody c
                     where c.facility_id = f.id and c.returned_at is null
                       and now() >= coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours)) + make_interval(mins => f.grace_minutes)),
        'staff', (select count(*) from public.staff s where s.facility_id = f.id and s.active),
        'inspections_due', (select count(*) from public.maintenance_plans m where m.facility_id = f.id and m.active and m.next_due_at <= now())
      ) as row
      from public.facilities f
      where f.org_id = p_org and f.archived_at is null
        and (p_org in (select public.orgs_with_permission('view')) or f.id in (select public.facilities_with_permission('view')))
    ) q), '[]'::jsonb);
end;
$$;

-- Move an available item to another facility of the same organisation. The manager needs asset rights at BOTH facilities.
create function public.move_asset(p_asset_id uuid, p_to_facility uuid) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_asset public.assets;
  v_src public.facilities;
  v_dst public.facilities;
  v_new public.assets;
  v_user uuid := (select auth.uid());
begin
  select * into v_asset from public.assets where id = p_asset_id;                 -- read without a lock, authorise first
  perform public._require_permission(v_asset.org_id, v_asset.facility_id, 'manage_assets');
  select * into v_dst from public.facilities where id = p_to_facility;
  if v_dst.id is null or v_dst.org_id <> v_asset.org_id then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_dst.org_id, v_dst.id, 'manage_assets');
  select * into v_asset from public.assets where id = p_asset_id for update;       -- then lock and re-read
  select * into v_src from public.facilities where id = v_asset.facility_id;
  if v_src.id = v_dst.id then raise exception 'Choose a different facility'; end if;
  if v_dst.archived_at is not null then raise exception 'That facility has been archived'; end if;
  if v_asset.status <> 'available' then raise exception 'Only an available item can be moved. Return it or resolve its fault first'; end if;

  update public.assets set status = 'retired', updated_at = now() where id = v_asset.id;
  update public.maintenance_plans set active = false where asset_id = v_asset.id and active;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_user, 'retired', left('Moved to ' || v_dst.name, 200));
  insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
    values (v_dst.org_id, v_dst.id, v_asset.name, v_asset.category, public._new_short_code(v_dst.id), public._new_qr_token())
    returning * into v_new;
  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    values (v_new.org_id, v_new.facility_id, v_new.id, v_user, 'created', left('Moved in from ' || v_src.name, 200));
  perform public._audit(v_asset.org_id, v_asset.facility_id, 'asset_moved', v_asset.id, left('To ' || v_dst.name, 200));
  return jsonb_build_object('id', v_new.id, 'short_code', v_new.short_code, 'facility_id', v_dst.id);
end;
$$;

-- Archive a facility (owners and administrators). Refused while anything is out, while a hand-over is pending, or for the last facility.
create function public.archive_facility(p_facility_id uuid, p_confirm_name text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_fac public.facilities;
  v_user uuid := (select auth.uid());
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_fac.org_id, null, 'manage_facilities');
  select * into v_fac from public.facilities where id = p_facility_id for update;
  if v_fac.archived_at is not null then raise exception 'This facility is already archived'; end if;
  if trim(coalesce(p_confirm_name, '')) <> v_fac.name then raise exception 'Type the facility name exactly to confirm'; end if;
  if not exists (select 1 from public.facilities f where f.org_id = v_fac.org_id and f.id <> v_fac.id and f.archived_at is null) then
    raise exception 'This is the last active facility, so it cannot be archived';
  end if;
  if exists (select 1 from public.custody c where c.facility_id = v_fac.id and c.returned_at is null)
     or exists (select 1 from public.assets a where a.facility_id = v_fac.id and a.status = 'checked_out') then
    raise exception 'Something is still checked out. Return it first';
  end if;
  if exists (select 1 from public.transfers t where t.facility_id = v_fac.id and t.status = 'pending') then
    raise exception 'A hand-over is still pending. Wait for it to finish or cancel it first';
  end if;

  insert into public.asset_events (org_id, facility_id, asset_id, actor_user_id, type, note)
    select a.org_id, a.facility_id, a.id, v_user, 'retired', 'Facility archived'
      from public.assets a where a.facility_id = v_fac.id and a.status <> 'retired';
  update public.assets set status = 'retired', updated_at = now() where facility_id = v_fac.id and status <> 'retired';
  update public.kiosks set revoked_at = coalesce(revoked_at, now()), token_hash = null, enrol_token_hash = null where facility_id = v_fac.id and revoked_at is null;
  update public.staff set active = false where facility_id = v_fac.id and active;
  update public.maintenance_plans set active = false where facility_id = v_fac.id and active;
  update public.facilities set archived_at = now(), alerts_enabled = false where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'facility_archived', v_fac.id, left(v_fac.name, 200));
end;
$$;

revoke all on function public._archived_block(), public.move_asset(uuid, uuid), public.archive_facility(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.move_asset(uuid, uuid), public.archive_facility(uuid, text) to authenticated;
