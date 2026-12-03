-- AssetTap Phase 7 / data retention (additive): the notification queue keeps recipient e-mail addresses, so finished rows
-- must not live forever. Sent and permanently failed rows are removed 90 days after they finished (never fewer than 7).
-- Pending and in-progress rows are never touched. The scheduled job calls this; it is safe to run any number of times.
-- (If an item is still overdue 90 days after its alert was sent and then removed, one new alert may be queued: acceptable.)

create function public.purge_old_notifications(p_now timestamptz default now(), p_keep_days integer default 90) returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_n integer;
begin
  if p_keep_days is null or p_keep_days < 7 then raise exception 'Keep finished notifications for at least 7 days'; end if;
  delete from public.notification_outbox where id in (
    select id from public.notification_outbox
     where status in ('sent', 'dead') and coalesce(sent_at, created_at) < p_now - make_interval(days => p_keep_days)
     order by created_at limit 1000 for update skip locked);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.purge_old_notifications(timestamptz, integer) from public, anon, authenticated, service_role;
grant execute on function public.purge_old_notifications(timestamptz, integer) to service_role;
