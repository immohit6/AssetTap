-- AssetTap Phase 3 / M3.5 (auto-flag option): automatic missing-equipment escalation (additive).
-- A facility can choose a number of days (1 to 90). An item still out that many days after its due time plus grace is marked
-- missing by the system: its holding closes, any waiting hand-over ends, the history keeps who last held it, and managers
-- are queued an alert (when the facility has alerts on). Off by default. Runs from the scheduled job; safe to run any number of times.

alter table public.facilities add column auto_missing_days integer check (auto_missing_days is null or auto_missing_days between 1 and 90);

alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated',
  'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked', 'pin_lockout_cleared', 'staff_bulk_imported',
  'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked', 'staff_anonymised',
  'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed',
  'maintenance_plan_created', 'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned',
  'auto_missing_changed'));

alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto'));

-- p_days null switches it off.
create function public.set_auto_missing(p_facility_id uuid, p_days integer) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_fac public.facilities;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_days is not null and p_days not between 1 and 90 then raise exception 'Choose between 1 and 90 days'; end if;
  update public.facilities set auto_missing_days = p_days where id = v_fac.id;
  perform public._audit(v_fac.org_id, v_fac.id, 'auto_missing_changed', v_fac.id,
    case when p_days is null then 'off' else 'on, ' || p_days || ' days after due' end);
end;
$$;

create function public.auto_flag_missing(p_now timestamptz default now()) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_asset public.assets;
  v_open public.custody;
  v_flagged integer := 0;
  v_alerts integer := 0;
  v_n integer;
  v_due timestamptz;
begin
  for r in
    select c.id as custody_id, c.asset_id, f.id as facility_id, f.auto_missing_days as days
      from public.custody c
      join public.facilities f on f.id = c.facility_id
     where c.returned_at is null and f.auto_missing_days is not null
       and p_now >= coalesce(c.due_at, c.checked_out_at + make_interval(hours => f.overdue_hours))
                    + make_interval(mins => f.grace_minutes) + make_interval(days => f.auto_missing_days)
     order by c.id
  loop
    -- Lock the item, then look again: it may have been returned, handed over or marked by a manager since the list was made.
    select * into v_asset from public.assets where id = r.asset_id for update skip locked;
    if v_asset.id is null or v_asset.status <> 'checked_out' then continue; end if;
    select * into v_open from public.custody where id = r.custody_id and returned_at is null;
    if v_open.id is null then continue; end if;
    perform public._end_pending_transfer(v_asset.id, 'cancelled', 'system', null, p_now);
    update public.custody set returned_at = greatest(p_now, v_open.checked_out_at) where id = v_open.id;
    update public.assets set status = 'missing', updated_at = p_now where id = v_asset.id;
    insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, note, created_at)
      values (v_asset.org_id, v_asset.facility_id, v_asset.id, v_open.staff_id, 'missing',
              'Marked missing automatically: not returned ' || r.days || case when r.days = 1 then ' day' else ' days' end || ' after it was due', greatest(p_now, v_open.checked_out_at));
    v_flagged := v_flagged + 1;
    v_due := coalesce(v_open.due_at, v_open.checked_out_at);
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select v_asset.org_id, v_asset.facility_id, 'missing_auto', 'missing-auto:' || v_open.id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', v_asset.id, 'asset_name', v_asset.name, 'facility_name', f.name, 'timezone', f.timezone, 'due_at', v_due, 'days', r.days), p_now
        from public.facilities f, public._alert_recipients(v_asset.org_id, v_asset.facility_id, 'overdue', false) x
       where f.id = v_asset.facility_id and f.alerts_enabled
      on conflict (dedupe_key, recipient_user_id) do nothing;
    get diagnostics v_n = row_count; v_alerts := v_alerts + v_n;
  end loop;
  return jsonb_build_object('flagged', v_flagged, 'alerts', v_alerts);
end;
$$;
revoke all on function public.set_auto_missing(uuid, integer), public.auto_flag_missing(timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.set_auto_missing(uuid, integer) to authenticated;
grant execute on function public.auto_flag_missing(timestamptz) to service_role;
