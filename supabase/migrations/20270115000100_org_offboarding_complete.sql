-- Complete customer deletion and export (found 11 Dec 2026).
-- delete_organisation and export_organisation were last updated on 30 Dec 2026. Tables added since hold customer data (tasks, inspections,
-- forms, handovers, plan changes, upgrade requests, passkeys, quarantine records, dock controllers, promotions, payments...). About 25 of them
-- block the delete with a foreign key, so deleting any customer who had used those features failed, and none of them was exported.
-- Several protection triggers also refused every delete, including the organisation-being-deleted case, so those triggers now allow a
-- row to go ONLY while assettap.org_delete names that row's own organisation (set solely inside delete_organisation, never by an app role).
-- Updates and truncates stay refused, and history of every other organisation stays protected. platform_audit_log is kept on purpose.

-- ------------------------------------------------------------------ guards that let one organisation's rows go during its deletion

create or replace function public._org_ledger_guard() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = (to_jsonb(old) ->> 'org_id') then return old; end if;
  raise exception 'This record is append-only';
end;
$$;

create or replace function public._template_ledger_guard() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = (select t.org_id::text from public.form_templates t where t.id = old.template_id) then return old; end if;
  raise exception 'This record is append-only';
end;
$$;

drop trigger inspection_runs_no_change on public.inspection_runs;
create trigger inspection_runs_no_change before delete or update on public.inspection_runs for each row execute function public._org_ledger_guard();
drop trigger inspection_verifications_no_change on public.inspection_verifications;
create trigger inspection_verifications_no_change before delete or update on public.inspection_verifications for each row execute function public._org_ledger_guard();
drop trigger org_support_notes_no_change on public.org_support_notes;
create trigger org_support_notes_no_change before delete or update on public.org_support_notes for each row execute function public._org_ledger_guard();
drop trigger task_completions_no_change on public.task_completions;
create trigger task_completions_no_change before delete or update on public.task_completions for each row execute function public._org_ledger_guard();
drop trigger task_events_no_change on public.task_events;
create trigger task_events_no_change before delete or update on public.task_events for each row execute function public._org_ledger_guard();
drop trigger billing_payments_no_change on public.billing_payments;
create trigger billing_payments_no_change before delete or update on public.billing_payments for each row execute function public._org_ledger_guard();
drop trigger promotion_redemptions_no_change on public.promotion_redemptions;
create trigger promotion_redemptions_no_change before delete or update on public.promotion_redemptions for each row execute function public._org_ledger_guard();
drop trigger form_template_events_no_change on public.form_template_events;
create trigger form_template_events_no_change before delete or update on public.form_template_events for each row execute function public._template_ledger_guard();

create or replace function public._asset_hold_guard() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
    raise exception 'Quarantine records cannot be deleted (append-only)';
  end if;
  if tg_op = 'TRUNCATE' then raise exception 'Quarantine records cannot be deleted (append-only)'; end if;
  if old.status <> 'open' or new.status <> 'released'
     or (new.org_id, new.facility_id, new.asset_id, new.severity, new.reason, new.placed_by, new.placed_at) is distinct from
        (old.org_id, old.facility_id, old.asset_id, old.severity, old.reason, old.placed_by, old.placed_at) then
    raise exception 'A quarantine record can only be released, once (append-only)';
  end if;
  return new;
end;
$$;

create or replace function public._grants_guard() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
    raise exception 'entitlement_grants cannot be deleted';
  end if;
  if old.revoked_at is not null or new.revoked_at is null
     or (to_jsonb(new) - 'revoked_at') is distinct from (to_jsonb(old) - 'revoked_at') then
    raise exception 'A grant can only be ended, not changed';
  end if;
  return new;
end;
$$;

create or replace function public.staff_passkey_events_immutable() returns trigger
language plpgsql set search_path = pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  raise exception 'staff_passkey_events is append-only' using errcode = '42501';
end;
$$;

create or replace function public._evidence_guard() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
    if old.confirmed_at is not null then raise exception 'inspection_evidence is append-only' using errcode = '42501'; end if;
    return old;
  end if;
  if tg_op = 'TRUNCATE' then raise exception 'inspection_evidence is append-only' using errcode = '42501'; end if;
  if (new.id, new.org_id, new.facility_id, new.session_id, new.storage_path, new.sha256, new.dhash, new.bytes, new.created_at, new.retention_until)
     is distinct from (old.id, old.org_id, old.facility_id, old.session_id, old.storage_path, old.sha256, old.dhash, old.bytes, old.created_at, old.retention_until)
     or (old.run_id is not null and new.run_id is distinct from old.run_id) or (old.confirmed_at is not null and new.confirmed_at is distinct from old.confirmed_at)
     or (old.purged_at is not null and new.purged_at is distinct from old.purged_at) then
    raise exception 'inspection_evidence is append-only' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public._inspection_flag_guard() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'inspection_flags is append-only' using errcode = '42501'; end if;
  if (new.id, new.org_id, new.facility_id, new.run_id, new.kind, new.detail, new.created_at) is distinct from (old.id, old.org_id, old.facility_id, old.run_id, old.kind, old.detail, old.created_at)
     or old.resolved_at is not null then
    raise exception 'inspection_flags is append-only' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public._org_override_guard() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  if tg_op <> 'UPDATE' or old.revoked_at is not null
     or (to_jsonb(new) - 'revoked_at' - 'revoked_by') is distinct from (to_jsonb(old) - 'revoked_at' - 'revoked_by') then
    raise exception 'Overrides can only be ended, never edited or deleted';
  end if;
  return new;
end;
$$;

create or replace function public._promotions_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and current_setting('assettap.org_delete', true) = old.org_id::text then return old; end if;
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'Promotions are never deleted'; end if;
  if (to_jsonb(new) - array['status', 'stripe_coupon_id', 'stripe_promotion_code_id', 'disabled_at'])
     is distinct from (to_jsonb(old) - array['status', 'stripe_coupon_id', 'stripe_promotion_code_id', 'disabled_at']) then
    raise exception 'A promotion cannot be edited. Disable it and create a new one.';
  end if;
  if old.status = 'disabled' and new.status <> 'disabled' then raise exception 'A disabled promotion cannot be turned back on'; end if;
  if old.status = 'active' and new.status = 'pending' then raise exception 'That promotion status change is not allowed'; end if;
  if old.stripe_coupon_id is not null and (new.stripe_coupon_id, new.stripe_promotion_code_id) is distinct from (old.stripe_coupon_id, old.stripe_promotion_code_id) then
    raise exception 'The Stripe ids of a promotion cannot change';
  end if;
  return new;
end;
$$;

create or replace function public._form_version_frozen() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('assettap.org_delete', true) = (select t.org_id::text from public.form_templates t where t.id = old.template_id) then return old; end if;
    if old.status <> 'draft' then raise exception 'A published template version cannot be deleted'; end if;
    return old;
  end if;
  if old.status <> 'draft' then
    if new.definition is distinct from old.definition or new.template_id <> old.template_id or new.version <> old.version
       or not (old.status = 'published' and new.status = 'retired') then
      raise exception 'A published template version cannot be changed';
    end if;
  end if;
  return new;
end;
$$;

-- Removes keys that could be secrets or credentials from a list of exported rows (hashes, tokens, key material, storage paths).
create or replace function public._export_clean(p jsonb) returns jsonb
language sql immutable set search_path = pg_temp
as $$
  select coalesce(jsonb_agg((select coalesce(jsonb_object_agg(x.k, x.v), '{}'::jsonb) from jsonb_each(e) as x(k, v)
                              where x.k !~* '(hash|secret|token|credential|public_key|user_handle|storage_path|idempotency)')), '[]'::jsonb)
    from jsonb_array_elements(coalesce(p, '[]'::jsonb)) e
$$;
revoke all on function public._export_clean(jsonb), public._org_ledger_guard(), public._template_ledger_guard() from public, anon, authenticated, service_role;

-- ------------------------------------------------------------------ the functions themselves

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

create or replace function public.export_organisation(p_org uuid) returns jsonb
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
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'pin_hash' - 'setup_hash' - 'badge_hash') from public.people p where p.org_id = p_org), '[]'),
    'staff', coalesce((select jsonb_agg(to_jsonb(s) - 'pin_hash') from public.staff s where s.org_id = p_org), '[]'),
    'staff_access_periods', coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at) from public.staff_access_periods q where q.org_id = p_org), '[]'),
    'job_roles', coalesce((select jsonb_agg(to_jsonb(r) order by r.sort) from public.job_roles r where r.org_id = p_org), '[]'),
    'staff_job_roles', coalesce((select jsonb_agg(to_jsonb(r)) from public.staff_job_roles r where r.org_id = p_org), '[]'),
    'allocation_pools', coalesce((select jsonb_agg(to_jsonb(p)) from public.allocation_pools p where p.org_id = p_org), '[]'),
    'asset_allocations', coalesce((select jsonb_agg(to_jsonb(a)) from public.asset_allocations a where a.org_id = p_org), '[]'),
    'docks', coalesce((select jsonb_agg(to_jsonb(d)) from public.docks d where d.org_id = p_org), '[]'),
    'equipment_reservations', coalesce((select jsonb_agg(to_jsonb(r) - 'idempotency_key' order by r.created_at) from public.equipment_reservations r where r.org_id = p_org), '[]'),
    'dock_events', coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from public.dock_events e where e.org_id = p_org), '[]'),
    'assets', coalesce((select jsonb_agg(to_jsonb(a) - 'qr_token' order by a.created_at) from public.assets a where a.org_id = p_org), '[]'),
    'kiosks', coalesce((select jsonb_agg(to_jsonb(k) - 'token_hash' - 'enrol_token_hash') from public.kiosks k where k.org_id = p_org), '[]'),
    'custody', coalesce((select jsonb_agg(to_jsonb(c)) from public.custody c where c.org_id = p_org), '[]'),
    'transfers', coalesce((select jsonb_agg(to_jsonb(t)) from public.transfers t where t.org_id = p_org), '[]'),
    'jobs', coalesce((select jsonb_agg(to_jsonb(j) order by j.created_at) from public.jobs j where j.org_id = p_org), '[]'),
    'job_events', coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from public.job_events e where e.org_id = p_org), '[]'),
    'asset_events', coalesce((select jsonb_agg(to_jsonb(e) - 'idempotency_key' order by e.created_at, e.id) from public.asset_events e where e.org_id = p_org), '[]'),
    'maintenance_plans', coalesce((select jsonb_agg(to_jsonb(m)) from public.maintenance_plans m where m.org_id = p_org), '[]'),
    'maintenance_records', coalesce((select jsonb_agg(to_jsonb(r) order by r.done_at) from public.maintenance_records r where r.org_id = p_org), '[]'),
    'audit_log', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at, l.id) from public.audit_log l where l.org_id = p_org), '[]'),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role)) from public.memberships m where m.org_id = p_org), '[]'))
    || jsonb_build_object(
    'task_schedules', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.task_schedules x where x.org_id = p_org)),
    'task_occurrences', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.task_occurrences x where x.org_id = p_org)),
    'task_completions', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.task_completions x where x.org_id = p_org)),
    'task_events', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.task_events x where x.org_id = p_org)),
    'inspection_sessions', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.inspection_sessions x where x.org_id = p_org)),
    'inspection_runs', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.inspection_runs x where x.org_id = p_org)),
    'inspection_evidence', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.inspection_evidence x where x.org_id = p_org)),
    'inspection_flags', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.inspection_flags x where x.org_id = p_org)),
    'inspection_verifications', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.inspection_verifications x where x.org_id = p_org)),
    'shift_handovers', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.shift_handovers x where x.org_id = p_org)),
    'handover_confirmations', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.handover_confirmations x where x.org_id = p_org)),
    'handover_escalations', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.handover_escalations x where x.org_id = p_org)),
    'plan_changes', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.plan_changes x where x.org_id = p_org)),
    'plan_change_requests', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.plan_change_requests x where x.org_id = p_org)),
    'upgrade_requests', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.upgrade_requests x where x.org_id = p_org)),
    'asset_holds', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.asset_holds x where x.org_id = p_org)),
    'dock_controllers', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.dock_controllers x where x.org_id = p_org)),
    'dock_unlock_commands', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.dock_unlock_commands x where x.org_id = p_org)),
    'billing_payments', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.billing_payments x where x.org_id = p_org)),
    'onboarding_progress', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.onboarding_progress x where x.org_id = p_org)),
    'org_feature_overrides', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.org_feature_overrides x where x.org_id = p_org)),
    'promotions', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.promotions x where x.org_id = p_org)),
    'promotion_redemptions', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.promotion_redemptions x where x.org_id = p_org)),
    'staff_passkeys', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.staff_passkeys x where x.org_id = p_org)),
    'staff_passkey_events', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.staff_passkey_events x where x.org_id = p_org)),
    'form_templates', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.form_templates x where x.org_id = p_org)),
    'form_template_versions', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.form_template_versions x where x.template_id in (select id from public.form_templates where org_id = p_org))),
    'form_template_events', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.form_template_events x where x.template_id in (select id from public.form_templates where org_id = p_org))),
    'allocation_temp', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.allocation_temp x where x.org_id = p_org)),
    'allocation_subjects', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.allocation_subjects x where x.asset_id in (select id from public.assets where org_id = p_org))),
    'asset_hardware_state', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.asset_hardware_state x where x.asset_id in (select id from public.assets where org_id = p_org))),
    'pool_roles', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.pool_roles x where x.pool_id in (select id from public.allocation_pools where org_id = p_org))),
    'dock_bays', public._export_clean((select jsonb_agg(to_jsonb(x)) from public.dock_bays x where x.dock_id in (select id from public.docks where org_id = p_org))),
    'not_included', 'Internal platform notes and one-off sign-in challenges are not part of the export.');
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'org_exported', p_org::text);
  return v;
end;
$$;

-- Same privileges as before (service role only); create or replace keeps them, restated here so they are explicit.
revoke all on function public.delete_organisation(uuid, text), public.export_organisation(uuid) from public, anon, authenticated;
grant execute on function public.delete_organisation(uuid, text), public.export_organisation(uuid) to service_role;
