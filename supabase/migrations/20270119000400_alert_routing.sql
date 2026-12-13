-- Manager alert routing (owner request, 13 Dec 2026): a facility's managers can choose WHICH managers get WHICH kind of alert
-- (for example fault and inspection alerts to the maintenance manager only, overdue alerts to the night supervisor).
-- Additive and forward-only. With no routes saved nothing changes: recipients are exactly who they were.
--
-- Rules that keep an alert from ever being lost:
--  * Routing only narrows WHO among the managers already eligible (role, facility grant). It never adds anyone.
--  * A person's own opt-out still applies. If nobody chosen can receive the alert (all opted out, left, or lost access to the facility),
--    the alert goes to everyone eligible, exactly as it does today.
--  * Owner escalations (owners only) and mandatory safety quarantines ignore routes and reach everyone eligible.
--  * Routes are per facility and per kind. Only people who manage that facility can be chosen, and only someone who may change the
--    facility's shift and alert settings can change them. Every change is written to the audit history (counts only, no addresses).

create table public.alert_routes (
  facility_id uuid not null references public.facilities (id) on delete cascade,
  kind text not null check (kind in ('overdue', 'fault', 'maintenance', 'handover', 'task', 'missing', 'quarantine', 'warranty')),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (facility_id, kind, user_id)
);
create index alert_routes_user_fk on public.alert_routes (user_id);
alter table public.alert_routes enable row level security;
revoke all on public.alert_routes from public, anon, authenticated, service_role;

-- One more administrative action in the audit history (the full existing list, plus 'alert_route_changed').
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action in (
  'staff_created', 'staff_pin_reset', 'staff_deactivated', 'staff_reactivated', 'kiosk_created', 'kiosk_link_reissued', 'kiosk_revoked',
  'pin_lockout_cleared', 'staff_bulk_imported', 'member_role_changed', 'facility_grant_changed', 'setup_code_issued', 'staff_unlocked',
  'staff_anonymised', 'facility_rules_changed', 'transfer_forced', 'assets_bulk_imported', 'alert_settings_changed', 'maintenance_plan_created',
  'maintenance_plan_changed', 'facility_created', 'facility_updated', 'staff_assigned', 'auto_missing_changed', 'note_redacted', 'asset_moved',
  'facility_archived', 'job_created', 'job_assigned', 'job_cancelled', 'client_created', 'badge_registered', 'badge_removed',
  'badge_signin_changed', 'guest_registered', 'guest_extended', 'guest_revoked', 'guest_reauthorised', 'guest_converted',
  'guest_equipment_changed', 'dock_phone_added', 'dock_phone_changed', 'dock_phone_state_changed', 'dock_phone_replaced', 'dock_bay_changed',
  'dock_created', 'allocation_changed', 'pool_changed', 'job_role_changed', 'staff_role_changed', 'temp_assignment_changed',
  'reservation_cancelled', 'dock_settings_changed', 'reconciliation_resolved', 'dock_controller_registered', 'dock_controller_revoked',
  'telemetry_settings_changed', 'emergency_custody', 'due_extended', 'handover_settings_changed', 'handover_confirmed', 'handover_escalated',
  'plan_change_requested', 'plan_changed', 'assets_plan_selection', 'asset_plan_return', 'staff_designations_imported', 'asset_hold_placed',
  'asset_hold_released', 'staff_passkeys_revoked', 'upgrade_requested', 'alert_route_changed'));

-- The one place that decides who receives an alert. Same signature and columns as before; routes are applied here and nowhere else,
-- so every existing alert (overdue, fault, task, handover, maintenance, missing, quarantine, warranty) follows them with no other change.
create or replace function public._alert_recipients(p_org uuid, p_facility uuid, p_kind text, p_owners_only boolean, p_mandatory boolean)
returns table (rcpt_user_id uuid, rcpt_email text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with eligible as (
    select m.user_id, u.email::text as email
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.org_id = p_org and u.email is not null
       and (case when p_owners_only then m.role = 'owner'
                 else m.role in ('owner', 'org_admin')
                   or (m.role = 'facility_manager' and exists (select 1 from public.facility_grants g where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = p_facility)) end)
       and (p_mandatory or coalesce((select pr.enabled from public.notification_prefs pr where pr.user_id = m.user_id and pr.kind = p_kind), true))
  ), chosen as (
    select e.user_id, e.email
      from eligible e
     where not p_owners_only and not p_mandatory
       and exists (select 1 from public.alert_routes r where r.facility_id = p_facility and r.kind = p_kind and r.user_id = e.user_id)
  )
  select c.user_id, c.email from chosen c
  union all
  select e.user_id, e.email from eligible e where not exists (select 1 from chosen)
$$;
revoke all on function public._alert_recipients(uuid, uuid, text, boolean, boolean) from public, anon, authenticated, service_role;

-- Who manages this facility and who each kind of alert goes to now. Only someone who may change the facility's alert settings can read it.
create function public.facility_alert_routing(p_facility_id uuid) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare v_fac public.facilities; v_mgr jsonb;
begin
  select * into v_fac from public.facilities where id = p_facility_id;
  if v_fac.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'role', m.role) order by u.email), '[]'::jsonb) into v_mgr
    from public.memberships m
    join auth.users u on u.id = m.user_id
   where m.org_id = v_fac.org_id and u.email is not null
     and (m.role in ('owner', 'org_admin')
          or (m.role = 'facility_manager' and exists (select 1 from public.facility_grants g where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = v_fac.id)));
  return jsonb_build_object('managers', v_mgr, 'routes', coalesce((
    select jsonb_object_agg(x.kind, x.ids)
      from (select r.kind, jsonb_agg(r.user_id order by r.user_id) as ids
              from public.alert_routes r
             where r.facility_id = v_fac.id
               and exists (select 1 from jsonb_array_elements(v_mgr) e where (e ->> 'user_id')::uuid = r.user_id)
             group by r.kind) x), '{}'::jsonb));
end;
$$;

-- Replace the managers chosen for one kind of alert at one facility. An empty list clears it (everyone who manages the facility, as before).
create function public.set_alert_route(p_facility_id uuid, p_kind text, p_users uuid[]) returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_fac public.facilities; v_ids uuid[]; v_ok integer;
begin
  select * into v_fac from public.facilities where id = p_facility_id for update;   -- one change at a time per facility
  if v_fac.id is null then raise exception 'Not authorised' using errcode = '42501'; end if;
  perform public._require_permission(v_fac.org_id, v_fac.id, 'manage_shifts');
  if p_kind is null or p_kind not in ('overdue', 'fault', 'maintenance', 'handover', 'task', 'missing', 'quarantine', 'warranty') then raise exception 'Unknown kind of notification'; end if;
  if p_users is null then raise exception 'Choose who should get these alerts'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(p_users) x where x is not null;
  if cardinality(v_ids) > 25 then raise exception 'Choose up to 25 people'; end if;
  select count(*) into v_ok
    from public.memberships m
    join auth.users u on u.id = m.user_id
   where m.org_id = v_fac.org_id and m.user_id = any (v_ids) and u.email is not null
     and (m.role in ('owner', 'org_admin')
          or (m.role = 'facility_manager' and exists (select 1 from public.facility_grants g where g.user_id = m.user_id and g.org_id = m.org_id and g.facility_id = v_fac.id)));
  if v_ok <> cardinality(v_ids) then raise exception 'Choose people who manage this facility'; end if;
  delete from public.alert_routes where facility_id = v_fac.id and kind = p_kind;
  insert into public.alert_routes (facility_id, kind, user_id) select v_fac.id, p_kind, x from unnest(v_ids) x;
  perform public._audit(v_fac.org_id, v_fac.id, 'alert_route_changed', v_fac.id,
    p_kind || ': ' || case when cardinality(v_ids) = 0 then 'everyone who manages the facility' else cardinality(v_ids) || ' chosen' end);
  return cardinality(v_ids);
end;
$$;

revoke all on function public.facility_alert_routing(uuid), public.set_alert_route(uuid, text, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.facility_alert_routing(uuid), public.set_alert_route(uuid, text, uuid[]) to authenticated;
