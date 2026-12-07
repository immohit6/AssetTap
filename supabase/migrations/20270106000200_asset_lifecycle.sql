-- Stage 6, part 2: service and calibration schedules, warranty dates, and an alert when something serious is quarantined (D-071).
-- Service and calibration reuse the existing inspection plans (same due dates, same alerts, same "blocks collection when overdue" option): a plan simply
-- has a type. Warranty is a date on the item. A major or safety quarantine e-mails managers once each, through the existing outbox.

alter table public.maintenance_plans add column plan_type text not null default 'inspection' check (plan_type in ('inspection', 'service', 'calibration'));
alter table public.assets add column warranty_expires_on date check (warranty_expires_on is null or warranty_expires_on between date '2000-01-01' and date '2100-01-01');

create function public.set_maintenance_plan_type(p_plan_id uuid, p_type text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_plan public.maintenance_plans;
begin
  select * into v_plan from public.maintenance_plans where id = p_plan_id;
  if v_plan.id is null then raise exception 'Inspection not found'; end if;
  perform public._require_any_permission(v_plan.org_id, v_plan.facility_id, array['manage_assets', 'manage_jobs']);
  if p_type is null or p_type not in ('inspection', 'service', 'calibration') then raise exception 'Choose inspection, service or calibration.'; end if;
  update public.maintenance_plans set plan_type = p_type where id = v_plan.id;
  perform public._audit(v_plan.org_id, v_plan.facility_id, 'maintenance_plan_changed', v_plan.id, left(v_plan.title, 80) || ': type set to ' || p_type);
end;
$$;

create function public.set_asset_warranty(p_asset_id uuid, p_expires date) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a public.assets;
begin
  select * into a from public.assets where id = p_asset_id;
  if a.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(a.org_id, a.facility_id, 'manage_assets');
  if p_expires is not null and (p_expires < date '2000-01-01' or p_expires > date '2100-01-01') then raise exception 'Choose a warranty end date between 2000 and 2100.'; end if;
  update public.assets set warranty_expires_on = p_expires, updated_at = now() where id = a.id;
  perform public._audit(a.org_id, a.facility_id, 'maintenance_plan_changed', a.id,
    left('Warranty ' || coalesce('ends ' || p_expires::text, 'date cleared') || ': ' || a.name, 190));
end;
$$;
grant execute on function public.set_maintenance_plan_type(uuid, text), public.set_asset_warranty(uuid, date) to authenticated;
revoke all on function public.set_maintenance_plan_type(uuid, text), public.set_asset_warranty(uuid, date) from public, anon;

alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check
  check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto', 'guest_access_ended',
                  'handover_reminder', 'handover_escalation', 'task_reminder', 'task_missed', 'task_escalation', 'asset_quarantined'));

-- Major and safety quarantines e-mail managers once each (the same alerts switch as every other alert). Minor ones stay quiet.
create function public._asset_hold_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.severity in ('major', 'safety') then
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select new.org_id, new.facility_id, 'asset_quarantined', 'quarantine:' || new.id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', a.id, 'asset_name', a.name, 'facility_name', f.name, 'timezone', f.timezone, 'severity', new.severity, 'placed_at', new.placed_at), now()
        from public.assets a join public.facilities f on f.id = a.facility_id
        cross join lateral public._alert_recipients(new.org_id, new.facility_id, 'fault', false) x
       where a.id = new.asset_id and f.alerts_enabled and f.archived_at is null
      on conflict (dedupe_key, recipient_user_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public._asset_hold_notify() from public, anon, authenticated, service_role;
create trigger asset_holds_notify after insert on public.asset_holds for each row execute function public._asset_hold_notify();
