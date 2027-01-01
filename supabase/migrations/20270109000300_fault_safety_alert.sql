-- Final programme 1.4 (D-078): when staff tick "Possible safety concern" on a fault report, managers are told straight away and cannot switch that alert off.
-- The staff screen puts the words "Possible safety concern" at the start of the fault note (the note is chosen from a fixed list on the server, never typed by the browser).
-- This only alerts. It does not lock the item: a manager reads the report and quarantines it (the normal approved-return process applies).
-- Staff can never release or approve an item. The alert respects the facility's own alerts switch.
create function public._fault_safety_notify() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.type = 'fault_reported' and new.note like 'Possible safety concern%' then
    insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
      select new.org_id, new.facility_id, 'fault', 'fault:' || new.id, x.rcpt_user_id, x.rcpt_email,
             jsonb_build_object('asset_id', a.id, 'asset_name', a.name, 'facility_name', f.name, 'timezone', f.timezone, 'reported_at', new.created_at, 'severity', 'safety'), now()
        from public.assets a join public.facilities f on f.id = a.facility_id
        cross join lateral public._alert_recipients(new.org_id, new.facility_id, 'fault', false, true) x
       where a.id = new.asset_id and f.alerts_enabled and f.archived_at is null
      on conflict (dedupe_key, recipient_user_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public._fault_safety_notify() from public, anon, authenticated, service_role;
create trigger asset_events_fault_safety_notify after insert on public.asset_events for each row execute function public._fault_safety_notify();
