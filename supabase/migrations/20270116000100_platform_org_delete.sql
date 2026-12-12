-- Platform-owner "Delete customer" (11 Dec 2026). delete_organisation stays service_role only; these two wrappers let a signed-in platform
-- OWNER with a fresh authenticator code use it through the app. The database re-checks everything; the app also gates the button.

-- What the page needs before it offers the button: the name, whether deletion is blocked, and the inspection photo files to remove from storage.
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
  if v_status in ('active', 'trialing', 'past_due') then v_blocked := 'This customer has a live subscription. Cancel it first.'; end if;
  select coalesce(jsonb_agg(storage_path), '[]'::jsonb) into v_paths from public.inspection_evidence where org_id = p_org and purged_at is null;
  return jsonb_build_object('name', v_name, 'blocked_reason', v_blocked, 'evidence_paths', v_paths);
end;
$$;

create or replace function public.platform_org_delete(p_org uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  return public.delete_organisation(p_org, p_confirm_name);   -- checks the exact name, refuses a live subscription, writes the platform audit entry
end;
$$;

revoke all on function public.platform_org_delete_preview(uuid), public.platform_org_delete(uuid, text) from public, anon;
grant execute on function public.platform_org_delete_preview(uuid), public.platform_org_delete(uuid, text) to authenticated;
