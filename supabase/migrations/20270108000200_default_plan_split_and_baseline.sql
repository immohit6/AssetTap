-- D-075. Two things for the plan builder.
-- 1. The five features added in 20270108000100 were put on EVERY plan so nothing changed on the day they shipped. That would make the public
--    website promise everything on every plan. The starting split is now: Essential (starter) has recurring tasks only; Professional adds quarantine and
--    the operations report; Business and Enterprise have all five. The pilot plan keeps everything. The owner can change any of it in the plan builder.
--    (The 20270108000100 migration has only ever run on staging, so no customer loses anything they were promised.)
delete from public.plan_features
 where feature_key in ('recurring_tasks', 'quarantine', 'service_calibration', 'operations_report', 'all_facilities_report')
   and (plan_key, feature_key) not in (
     values ('starter', 'recurring_tasks'),
            ('professional', 'recurring_tasks'), ('professional', 'quarantine'), ('professional', 'operations_report'),
            ('business', 'recurring_tasks'), ('business', 'quarantine'), ('business', 'operations_report'), ('business', 'service_calibration'), ('business', 'all_facilities_report'),
            ('enterprise', 'recurring_tasks'), ('enterprise', 'quarantine'), ('enterprise', 'operations_report'), ('enterprise', 'service_calibration'), ('enterprise', 'all_facilities_report'),
            ('pilot', 'recurring_tasks'), ('pilot', 'quarantine'), ('pilot', 'operations_report'), ('pilot', 'service_calibration'), ('pilot', 'all_facilities_report'));

-- 2. "Included in every plan": tick a feature to put it on every public plan at once; untick one that is on every public plan to take it off all of them.
--    The website reads the plans, so it shows exactly this. Features can still be added to or removed from a single plan below it. Taking a feature away
--    is refused while customers are on a plan that has it (same rule as the single-plan builder), so nobody loses something they were shown when they subscribed.
create function public.platform_plan_set_baseline(p_features text[], p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_reason text := btrim(coalesce(p_reason, '')); v_plans text[]; v_want text[]; v_on_all text[]; v_add text[]; v_remove text[]; k text; pk text; v_missing text;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  v_plans := array(select key from public.plans where is_public and archived_at is null order by sort_order, key);
  if cardinality(v_plans) = 0 then raise exception 'There are no public plans'; end if;
  foreach k in array coalesce(p_features, '{}') loop
    if not exists (select 1 from public.features where key = k) then raise exception 'Unknown feature in the list'; end if;
  end loop;
  v_want := array(select distinct x from unnest(coalesce(p_features, '{}')) x union select key from public.features where core);
  v_on_all := array(select f.key from public.features f
                     where not exists (select 1 from unnest(v_plans) p where not exists (select 1 from public.plan_features pf where pf.plan_key = p and pf.feature_key = f.key)));
  v_add := array(select unnest(v_want) except select unnest(v_on_all));
  v_remove := array(select unnest(v_on_all) except select unnest(v_want));
  select r.requires_key into v_missing from public.feature_dependencies r
   where r.feature_key = any (v_want) and not (r.requires_key = any (v_want)) limit 1;
  if v_missing is not null then
    raise exception 'A chosen feature needs % as well. Add it to every plan too.', (select name from public.features where key = v_missing);
  end if;
  foreach pk in array v_plans loop
    if cardinality(v_remove) > 0 and public._plan_in_use(pk) then
      raise exception 'Customers are on the % plan, so a feature cannot be taken away from every plan. Take it off a plan nobody is on, or make a new plan.', (select name from public.plans where key = pk);
    end if;
  end loop;
  delete from public.plan_features where plan_key = any (v_plans) and feature_key = any (v_remove);
  foreach pk in array v_plans loop
    foreach k in array v_add loop insert into public.plan_features (plan_key, feature_key) values (pk, k) on conflict do nothing; end loop;
  end loop;
  insert into public.platform_audit_log (actor_user_id, action, detail)
    values ((select auth.uid()), 'plan_features_set', left('every public plan +' || cardinality(v_add) || ' -' || cardinality(v_remove) || ': ' || v_reason, 200));
  return jsonb_build_object('added', to_jsonb(v_add), 'removed', to_jsonb(v_remove));
end;
$$;
revoke all on function public.platform_plan_set_baseline(text[], text) from public, anon, service_role;
grant execute on function public.platform_plan_set_baseline(text[], text) to authenticated;
