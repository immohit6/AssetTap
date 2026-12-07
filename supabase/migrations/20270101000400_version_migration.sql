-- Stage 1: controlled migration of a customer to the newest published price version (D-057).
-- Grandfathered customers keep their old price until the platform owner moves them on purpose. Moving is one customer at a time,
-- needs a reason and a fresh authenticator code, and is audited. The server then changes the Stripe subscription; Stripe's own
-- confirmation (or the server right after) stamps the new version on the customer.

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled', 'plan_version_migration'));

-- Customers on a paid subscription whose price version is older than the plan's published version.
create function public.platform_version_migration_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'org_id', o.id, 'org_name', o.name, 'plan_key', b.plan_key, 'interval', b.interval,
      'from_version', coalesce(b.plan_version, 1), 'to_version', v.version,
      'from_cents', public._plan_price_v(b.plan_key, b.interval, coalesce(b.plan_version, 1)),
      'to_cents', public._plan_price_v(b.plan_key, b.interval, v.version)) order by o.name)
    from public.org_billing b
    join public.organizations o on o.id = b.org_id
    join public.plan_versions v on v.plan_key = b.plan_key and v.status = 'published'
   where b.status in ('active', 'past_due') and b.stripe_subscription_id is not null and coalesce(b.plan_version, 1) < v.version), '[]'::jsonb);
end;
$$;

-- Step 1 of a move: check everything and audit the request. Returns what the server needs to change the subscription.
create function public.platform_version_migrate_prepare(p_org uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); b public.org_billing; v public.plan_versions;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into b from public.org_billing where org_id = p_org for update;
  if b.org_id is null or b.status not in ('active', 'past_due') or b.stripe_subscription_id is null then
    raise exception 'That customer has no active subscription to move';
  end if;
  select * into v from public.plan_versions where plan_key = b.plan_key and status = 'published';
  if v.plan_key is null or coalesce(b.plan_version, 1) >= v.version then raise exception 'That customer is already on the newest price'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values (v_op, 'plan_version_migration', left(p_org::text || ' ' || b.plan_key || ' v' || coalesce(b.plan_version, 1) || ' to v' || v.version || ': ' || v_reason, 200));
  return jsonb_build_object('org_id', p_org, 'plan', b.plan_key, 'interval', b.interval, 'subscription', b.stripe_subscription_id, 'to_version', v.version,
    'quantity', greatest((select count(*) from public.facilities f where f.org_id = p_org and f.archived_at is null), 1));
end;
$$;

revoke all on function public.platform_version_migration_list(), public.platform_version_migrate_prepare(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.platform_version_migration_list(), public.platform_version_migrate_prepare(uuid, text) to authenticated;
