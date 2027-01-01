-- Public catalogue contract (P0, commercial launch programme). Additive: every field the website already reads is unchanged.
--
-- The public catalogue now says, per plan, everything the website and checkout need without guessing:
--   display_order       the order to show plans in (the database decides, not the website)
--   status              always 'published' here: drafts, scheduled versions, retired versions and private plans are never listed
--   effective_from      when the published version took effect
--   setup_fee_cents     one-time fee of the published version (already present; now part of the written contract)
--   active_assets_per_facility   a number, or null for "unlimited" (the portal may set an unlimited public plan)
--   assets_unlimited    the same fact as a plain boolean, so nobody has to interpret null
-- A plan is listed only when it is public, not archived AND has a published version, so a half-configured or archived plan can never appear.
-- ONE projection (_plan_catalogue_entry) feeds both the public catalogue and the owner portal's "preview as customers see it", so the two cannot drift apart.
create function public._plan_catalogue_entry(p_plan text) returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'key', p.key, 'name', p.name, 'version', p.version, 'status', 'published',
    'display_order', p.sort_order,
    'effective_from', pv.effective_from,
    'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
    'setup_fee_cents', coalesce(pv.setup_fee_cents, 0),
    'tax_treatment', p.tax_treatment,
    'active_assets_per_facility', p.max_assets, 'assets_unlimited', p.max_assets is null,
    'staff', 'unlimited',
    'features', (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'name', f.name, 'release_status', f.release_status, 'category', f.category) order by f.sort_order), '[]'::jsonb)
                 from public.plan_features pf join public.features f on f.key = pf.feature_key where pf.plan_key = p.key))
    from public.plans p
    left join public.plan_versions pv on pv.plan_key = p.key and pv.status = 'published'
   where p.key = p_plan;
$$;
revoke all on function public._plan_catalogue_entry(text) from public, anon, authenticated, service_role;

create or replace function public.get_plan_catalogue() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'trial_days', (select int_value from public.commercial_settings where key = 'trial_days'),
    'grace_days', public._billing_grace_days(),
    'plans', coalesce((select jsonb_agg(public._plan_catalogue_entry(p.key) order by p.sort_order, p.key)
      from public.plans p
     where p.is_public and p.archived_at is null
       and exists (select 1 from public.plan_versions pv where pv.plan_key = p.key and pv.status = 'published')), '[]'::jsonb));
$$;
revoke all on function public.get_plan_catalogue() from public, anon, authenticated, service_role;
grant execute on function public.get_plan_catalogue() to authenticated, service_role;   -- never anon: the website route reads it with the service role

-- The owner portal's preview uses the very same projection as the public catalogue.
create or replace function public.platform_plan_preview(p_plan text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p public.plans;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into p from public.plans where key = p_plan;
  if p.key is null then raise exception 'Unknown plan'; end if;
  return jsonb_build_object(
    'shown_publicly', p.is_public and p.archived_at is null and exists (select 1 from public.plan_versions pv where pv.plan_key = p.key and pv.status = 'published'),
    'entry', public._plan_catalogue_entry(p.key));
end;
$$;
revoke all on function public.platform_plan_preview(text) from public, anon, authenticated, service_role;
grant execute on function public.platform_plan_preview(text) to authenticated;
