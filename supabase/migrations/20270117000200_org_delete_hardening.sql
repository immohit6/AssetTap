-- Independent audit findings 1, 2 and 20.
--  1. The environment switch for deleting a customer is enforced in the database function the browser session can reach, not only in the app.
--     It is OFF everywhere until an operator turns it on with SQL for that one environment. The platform owner cannot change it from the app.
--  2. Photo files and sign-in accounts that outlive a deleted customer are queued inside the delete transaction, so removal can be retried until done.
--  20. A person whose ONLY organisation was deleted keeps their sign-in for 30 days, then it is removed (if they still belong to nothing and are not platform staff).
-- Additive. delete_organisation keeps its signature and every earlier behaviour; it is service-role only and not reachable from a browser session.

create table public.platform_switches (
  key text primary key check (key ~ '^[a-z_]{3,60}$'),
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.platform_switches enable row level security;
revoke all on public.platform_switches from public, anon, authenticated, service_role;
insert into public.platform_switches (key, enabled) values ('customer_delete', false);

create table public.storage_cleanup_queue (
  id bigint generated always as identity primary key,
  bucket text not null check (bucket ~ '^[a-z0-9-]{3,63}$'),
  path text not null check (char_length(path) between 1 and 1024),
  queued_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text,
  done_at timestamptz,
  unique (bucket, path)
);
create index storage_cleanup_pending_idx on public.storage_cleanup_queue (id) where done_at is null;
alter table public.storage_cleanup_queue enable row level security;
revoke all on public.storage_cleanup_queue from public, anon, authenticated, service_role;

create table public.account_retention_queue (
  user_id uuid primary key,
  queued_at timestamptz not null default now(),
  retain_until timestamptz not null,
  reason text not null
);
alter table public.account_retention_queue enable row level security;
revoke all on public.account_retention_queue from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ the switch, enforced where a browser session can reach
create or replace function public.platform_org_delete(p_org uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not coalesce((select enabled from public.platform_switches where key = 'customer_delete'), false) then
    raise exception 'Deleting a customer is switched off in this environment' using errcode = '42501', hint = 'delete_disabled';
  end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  return public.delete_organisation(p_org, p_confirm_name);   -- checks the exact name, refuses a live subscription, writes the platform audit entry
end;
$$;

-- The preview tells the page the switch state too, so it can say so plainly. It never reveals more than the owner may already see.
create or replace function public.platform_org_delete_preview(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_name text; v_status text; v_blocked text; v_paths jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select name into v_name from public.organizations where id = p_org;
  if v_name is null then raise exception 'Unknown organisation'; end if;
  select status into v_status from public.org_billing
   where org_id = p_org and plan_key <> 'pilot' and not (status = 'trialing' and stripe_subscription_id is null);
  if not coalesce((select enabled from public.platform_switches where key = 'customer_delete'), false) then v_blocked := 'Deleting a customer is switched off in this environment.';
  elsif v_status in ('active', 'trialing', 'past_due') then v_blocked := 'This customer has a live subscription. Cancel it first.'; end if;
  select coalesce(jsonb_agg(storage_path), '[]'::jsonb) into v_paths from public.inspection_evidence where org_id = p_org and purged_at is null;
  return jsonb_build_object('name', v_name, 'blocked_reason', v_blocked, 'evidence_paths', v_paths);
end;
$$;

create or replace function public.delete_organisation(p_org uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_org public.organizations;
  v_status text;
  n jsonb := '{}'::jsonb;
  c bigint;
begin
  select * into v_org from public.organizations where id = p_org;
  if v_org.id is null then raise exception 'Unknown organisation'; end if;
  if p_confirm_name is distinct from v_org.name then raise exception 'The organisation name does not match'; end if;
  select status into v_status from public.org_billing where org_id = p_org and plan_key <> 'pilot' and not (status = 'trialing' and stripe_subscription_id is null);   -- free trials and approved pilots have no paid subscription to cancel
  if v_status in ('active', 'trialing', 'past_due') then raise exception 'Cancel the subscription first'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_deleted', p_org::text);
  perform set_config('assettap.org_delete', p_org::text, true);
  -- Stored files and sign-in accounts that outlive the database rows are queued in the SAME transaction, so they can never be forgotten:
  -- if the delete rolls back the queue entries roll back with it, and if it commits they are certain to exist.
  insert into public.storage_cleanup_queue (bucket, path)
    select 'inspection-evidence', storage_path from public.inspection_evidence where org_id = p_org and purged_at is null and storage_path is not null
    on conflict (bucket, path) do nothing;
  insert into public.account_retention_queue (user_id, retain_until, reason)
    select m.user_id, now() + interval '30 days', 'organisation_deleted' from public.memberships m
     where m.org_id = p_org
       and not exists (select 1 from public.memberships o where o.user_id = m.user_id and o.org_id <> p_org)
       and not exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id)
    on conflict (user_id) do nothing;
  -- Children before parents.
  -- Data added by later features (children before parents). Platform records about the organisation (platform_audit_log) are kept on purpose.
  delete from public.upgrade_requests where org_id = p_org;
  delete from public.owner_notices where org_id = p_org;
  delete from public.plan_change_requests where org_id = p_org;
  delete from public.plan_changes where org_id = p_org;
  delete from public.onboarding_progress where org_id = p_org;
  delete from public.org_support_notes where org_id = p_org;
  delete from public.org_feature_overrides where org_id = p_org;
  delete from public.promotion_redemptions where org_id = p_org;
  delete from public.promotions where org_id = p_org;
  delete from public.billing_payments where org_id = p_org;
  delete from public.billing_locks where org_id = p_org;
  delete from public.staff_passkey_events where org_id = p_org;
  delete from public.staff_passkey_sessions where org_id = p_org;
  delete from public.staff_passkey_challenges where org_id = p_org;
  delete from public.staff_passkeys where org_id = p_org;
  delete from public.task_completions where org_id = p_org;
  delete from public.task_events where org_id = p_org;
  delete from public.task_occurrences where org_id = p_org;
  delete from public.task_schedules where org_id = p_org;
  delete from public.inspection_evidence where org_id = p_org;
  delete from public.inspection_flags where org_id = p_org;
  delete from public.inspection_verifications where org_id = p_org;
  delete from public.inspection_runs where org_id = p_org;
  delete from public.inspection_sessions where org_id = p_org;
  delete from public.handover_confirmations where org_id = p_org;
  delete from public.handover_escalations where org_id = p_org;
  delete from public.shift_handovers where org_id = p_org;
  delete from public.asset_holds where org_id = p_org;
  delete from public.dock_unlock_commands where org_id = p_org;
  delete from public.dock_controllers where org_id = p_org;
  delete from public.job_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('job_events', c);
  delete from public.jobs where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('jobs', c);
  delete from public.transfers where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('transfers', c);
  delete from public.custody where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('custody', c);
  delete from public.asset_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('asset_events', c);
  delete from public.maintenance_records where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_records', c);
  delete from public.maintenance_plans where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_plans', c);
  delete from public.form_template_events where template_id in (select id from public.form_templates where org_id = p_org);
  delete from public.form_template_versions where template_id in (select id from public.form_templates where org_id = p_org);
  delete from public.form_templates where org_id = p_org;
  delete from public.notification_outbox where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('notification_outbox', c);
  delete from public.audit_log where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('audit_log', c);
  delete from public.billing_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('billing_events', c);
  delete from public.pin_attempts where facility_id in (select id from public.facilities where org_id = p_org);
  delete from public.dock_events where org_id = p_org;
  delete from public.equipment_reservations where org_id = p_org;
  delete from public.allocation_temp where org_id = p_org;
  delete from public.allocation_subjects where asset_id in (select id from public.assets where org_id = p_org);
  delete from public.asset_allocations where org_id = p_org;
  delete from public.pool_roles where pool_id in (select id from public.allocation_pools where org_id = p_org);
  update public.allocation_pools set fallback_pool_id = null where org_id = p_org;
  delete from public.allocation_pools where org_id = p_org;
  delete from public.dock_bays where dock_id in (select id from public.docks where org_id = p_org);
  delete from public.docks where org_id = p_org;
  delete from public.asset_hardware_state where asset_id in (select id from public.assets where org_id = p_org);
  delete from public.staff_job_roles where org_id = p_org;
  delete from public.job_roles where org_id = p_org;
  delete from public.kiosks where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('kiosks', c);
  delete from public.shifts where org_id = p_org;
  delete from public.facility_grants where org_id = p_org;
  delete from public.staff_access_periods where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff_access_periods', c);
  delete from public.staff where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff', c);
  delete from public.assets where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('assets', c);
  delete from public.people where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('people', c);
  delete from public.memberships where org_id = p_org;
  delete from public.billing_checkouts where org_id = p_org;
  delete from public.entitlement_grants where org_id = p_org;
  delete from public.facility_entitlements where org_id = p_org;
  delete from public.org_billing where org_id = p_org;
  delete from public.facilities where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('facilities', c);
  delete from public.organizations where id = p_org;
  perform set_config('assettap.org_delete', '', true);
  return n;
end;
$$;

-- ------------------------------------------------------------------ retrying file removal (service role only; the daily job and the delete action call these)
create function public.storage_cleanup_claim(p_limit integer default 100) returns table (id bigint, bucket text, path text)
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'Bad limit'; end if;
  return query
    with c as (select q.id from public.storage_cleanup_queue q where q.done_at is null and q.attempts < 50 order by q.id limit p_limit for update skip locked)
    update public.storage_cleanup_queue q set attempts = q.attempts + 1 from c where q.id = c.id returning q.id, q.bucket, q.path;
end;
$$;
create function public.storage_cleanup_done(p_ids bigint[]) returns integer
language sql security definer set search_path = public, pg_temp
as $$ with u as (update public.storage_cleanup_queue set done_at = now(), last_error = null where id = any(p_ids) and done_at is null returning 1) select count(*)::integer from u $$;
create function public.storage_cleanup_failed(p_ids bigint[], p_error text) returns void
language sql security definer set search_path = public, pg_temp
as $$ update public.storage_cleanup_queue set last_error = left(coalesce(p_error, 'failed'), 200) where id = any(p_ids) and done_at is null $$;
create function public.storage_cleanup_pending() returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select count(*)::integer from public.storage_cleanup_queue where done_at is null $$;

-- ------------------------------------------------------------------ sign-in accounts left with nothing (audit finding 20)
-- Due = past the 30 days, and STILL in no organisation and still not platform staff. Anyone who has since joined another organisation is dropped from the queue.
create function public.account_retention_due(p_limit integer default 50) returns table (user_id uuid)
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'Bad limit'; end if;
  delete from public.account_retention_queue q
   where exists (select 1 from public.memberships m where m.user_id = q.user_id) or exists (select 1 from public.platform_admins pa where pa.user_id = q.user_id);
  return query select q.user_id from public.account_retention_queue q where q.retain_until <= now() order by q.retain_until limit p_limit;
end;
$$;
create function public.account_retention_done(p_user uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$ delete from public.account_retention_queue where user_id = p_user $$;
create function public.account_retention_pending() returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select count(*)::integer from public.account_retention_queue $$;

revoke all on function public.storage_cleanup_claim(integer), public.storage_cleanup_done(bigint[]), public.storage_cleanup_failed(bigint[], text), public.storage_cleanup_pending(),
  public.account_retention_due(integer), public.account_retention_done(uuid), public.account_retention_pending() from public, anon, authenticated;
grant execute on function public.storage_cleanup_claim(integer), public.storage_cleanup_done(bigint[]), public.storage_cleanup_failed(bigint[], text), public.storage_cleanup_pending(),
  public.account_retention_due(integer), public.account_retention_done(uuid), public.account_retention_pending() to service_role;
revoke all on function public.platform_org_delete_preview(uuid), public.platform_org_delete(uuid, text) from public, anon;
grant execute on function public.platform_org_delete_preview(uuid), public.platform_org_delete(uuid, text) to authenticated;
