-- AssetTap customer offboarding and housekeeping (additive).
-- 1. export_organisation: everything an organisation owns, as one JSON document, WITHOUT credentials or secrets.
-- 2. delete_organisation: the one controlled way to remove a whole organisation, including its append-only history.
--    Service role only (an operator runs it after the customer's written request). It needs the exact organisation name,
--    refuses while a subscription is live, writes a permanent operator-log entry, and opens a narrow, transaction-local,
--    single-organisation exception in the append-only triggers (privileges still deny every app role first).
-- 3. purge_old_pin_attempts: failed sign-in rows older than 30 days are removed by the daily job, not only opportunistically.
-- Backups keep deleted data until they expire (the privacy policy says so). Manager sign-in accounts are NOT deleted here:
-- a person can belong to other organisations; they are removed separately in the Supabase dashboard if asked.

-- Operator log: add the delete action; the actor is empty when run by the service role.
alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check check (action in ('overview_viewed', 'org_exported', 'org_deleted'));
alter table public.platform_audit_log alter column actor_user_id drop not null;

-- The four append-only triggers gain ONE extra way through: deleting rows of the organisation named in the transaction-local
-- setting 'assettap.org_delete'. Updates stay refused (apart from the existing privacy redaction), and truncate stays refused.
create or replace function public.asset_events_immutable() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  end if;
  if tg_op = 'UPDATE'
     and current_setting('assettap.ledger_redact', true) = 'on'
     and (to_jsonb(new) - 'response') = (to_jsonb(old) - 'response')
     and new.response is not distinct from (old.response - 'staff_name') then
    return new;
  end if;
  raise exception 'asset_events is append-only' using errcode = '42501';
end;
$$;

create or replace function public.audit_log_immutable() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  end if;
  if tg_op = 'UPDATE'
     and current_setting('assettap.ledger_redact', true) = 'on'
     and (to_jsonb(new) - 'detail') = (to_jsonb(old) - 'detail')
     and new.detail = 'Redacted for privacy' then
    return new;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end;
$$;

create or replace function public.maintenance_records_immutable() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  end if;
  raise exception 'maintenance_records is append-only' using errcode = '42501';
end;
$$;

create or replace function public._billing_events_immutable() returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and old.org_id is not null then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  end if;
  raise exception 'billing_events is append-only';
end;
$$;

create function public.export_organisation(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown organisation'; end if;
  v := jsonb_build_object(
    'exported_at', now(),
    'organisation', (select to_jsonb(o) from public.organizations o where o.id = p_org),
    'facilities', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at) from public.facilities f where f.org_id = p_org), '[]'),
    'shifts', coalesce((select jsonb_agg(to_jsonb(s)) from public.shifts s where s.org_id = p_org), '[]'),
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'pin_hash' - 'setup_hash') from public.people p where p.org_id = p_org), '[]'),
    'staff', coalesce((select jsonb_agg(to_jsonb(s) - 'pin_hash') from public.staff s where s.org_id = p_org), '[]'),
    'assets', coalesce((select jsonb_agg(to_jsonb(a) - 'qr_token' order by a.created_at) from public.assets a where a.org_id = p_org), '[]'),
    'kiosks', coalesce((select jsonb_agg(to_jsonb(k) - 'token_hash' - 'enrol_token_hash') from public.kiosks k where k.org_id = p_org), '[]'),
    'custody', coalesce((select jsonb_agg(to_jsonb(c)) from public.custody c where c.org_id = p_org), '[]'),
    'transfers', coalesce((select jsonb_agg(to_jsonb(t)) from public.transfers t where t.org_id = p_org), '[]'),
    'asset_events', coalesce((select jsonb_agg(to_jsonb(e) - 'idempotency_key' order by e.created_at, e.id) from public.asset_events e where e.org_id = p_org), '[]'),
    'maintenance_plans', coalesce((select jsonb_agg(to_jsonb(m)) from public.maintenance_plans m where m.org_id = p_org), '[]'),
    'maintenance_records', coalesce((select jsonb_agg(to_jsonb(r) order by r.done_at) from public.maintenance_records r where r.org_id = p_org), '[]'),
    'audit_log', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at, l.id) from public.audit_log l where l.org_id = p_org), '[]'),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role)) from public.memberships m where m.org_id = p_org), '[]'));
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_exported', p_org::text);
  return v;
end;
$$;

create function public.delete_organisation(p_org uuid, p_confirm_name text) returns jsonb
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
  select status into v_status from public.org_billing where org_id = p_org;
  if v_status in ('active', 'trialing', 'past_due') then raise exception 'Cancel the subscription first'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_deleted', p_org::text);
  perform set_config('assettap.org_delete', p_org::text, true);
  -- Children before parents.
  delete from public.transfers where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('transfers', c);
  delete from public.custody where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('custody', c);
  delete from public.asset_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('asset_events', c);
  delete from public.maintenance_records where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_records', c);
  delete from public.maintenance_plans where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('maintenance_plans', c);
  delete from public.notification_outbox where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('notification_outbox', c);
  delete from public.audit_log where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('audit_log', c);
  delete from public.billing_events where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('billing_events', c);
  delete from public.pin_attempts where facility_id in (select id from public.facilities where org_id = p_org);
  delete from public.kiosks where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('kiosks', c);
  delete from public.shifts where org_id = p_org;
  delete from public.facility_grants where org_id = p_org;
  delete from public.staff where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('staff', c);
  delete from public.assets where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('assets', c);
  delete from public.people where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('people', c);
  delete from public.memberships where org_id = p_org;
  delete from public.org_billing where org_id = p_org;
  delete from public.facilities where org_id = p_org; get diagnostics c = row_count; n := n || jsonb_build_object('facilities', c);
  delete from public.organizations where id = p_org;
  perform set_config('assettap.org_delete', '', true);
  return n;
end;
$$;

create function public.purge_old_pin_attempts(p_now timestamptz default now(), p_keep_days integer default 30) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_n integer;
begin
  if p_keep_days < 7 then raise exception 'Keep at least 7 days'; end if;
  with doomed as (
    select id from public.pin_attempts where created_at < p_now - make_interval(days => p_keep_days)
     order by created_at limit 5000 for update skip locked)
  delete from public.pin_attempts where id in (select id from doomed);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.export_organisation(uuid), public.delete_organisation(uuid, text), public.purge_old_pin_attempts(timestamptz, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.export_organisation(uuid), public.delete_organisation(uuid, text), public.purge_old_pin_attempts(timestamptz, integer) to service_role;
