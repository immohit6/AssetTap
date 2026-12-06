-- AssetTap Dock, revised role rules (additive).
--  * Random phone allocation is for authorised PCAs only. Every other role gets only phones a manager assigned to them (or their role);
--    if that phone is unavailable they are told to contact their manager and are never given a different one. A manager may authorise a
--    temporary replacement (allocation_temp, unchanged).
--  * Allocation settings are managed by owners and facility managers (with a grant for that facility) only. Organisation administrators
--    no longer hold manage_allocation.
-- "Random-pool eligible" is a flag on the role (set only on the built-in PCA role), so no phone numbers or role names are hard-coded in code paths.

alter table public.job_roles add column random_pool boolean not null default false;
update public.job_roles set random_pool = true where key = 'pca' and is_default;

create or replace function public._install_job_roles(p_org uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.job_roles (org_id, key, label, kind, grp, sort, is_default, random_pool)
  select p_org, v.key, v.label, v.kind, v.grp, v.sort, true, v.key = 'pca'
    from (values
      ('registered_nurse', 'Registered Nurse (RN)', 'professional', 'Nursing', 10),
      ('enrolled_nurse', 'Enrolled Nurse (EN)', 'professional', 'Nursing', 20),
      ('nurse_practitioner', 'Nurse Practitioner', 'professional', 'Nursing', 30),
      ('clinical_nurse_specialist', 'Clinical Nurse Specialist / Consultant', 'professional', 'Nursing', 40),
      ('pca', 'Personal Care Assistant (PCA)', 'professional', 'Personal care', 110),
      ('ain', 'Assistant in Nursing (AIN)', 'professional', 'Personal care', 120),
      ('care_worker', 'Care Worker / Care Service Employee', 'professional', 'Personal care', 130),
      ('medication_competent_carer', 'Medication-competent Care Worker', 'professional', 'Personal care', 140),
      ('student', 'Student / Trainee (supervised)', 'professional', 'Personal care', 150),
      ('team_leader', 'Team Leader', 'operational', 'Leadership and coordination', 210),
      ('nurse_in_charge', 'Nurse in Charge / Shift Coordinator', 'operational', 'Leadership and coordination', 220),
      ('clinical_care_coordinator', 'Clinical Care Coordinator', 'operational', 'Leadership and coordination', 230),
      ('care_manager', 'Care Manager / Director of Nursing', 'operational', 'Leadership and coordination', 240),
      ('residential_manager', 'Residential / General Manager', 'operational', 'Leadership and coordination', 250),
      ('quality_compliance_officer', 'Quality and Compliance Officer', 'operational', 'Leadership and coordination', 260),
      ('infection_control_lead', 'Infection Prevention and Control Lead', 'operational', 'Leadership and coordination', 270),
      ('physiotherapist', 'Physiotherapist', 'professional', 'Allied health', 310),
      ('occupational_therapist', 'Occupational Therapist', 'professional', 'Allied health', 320),
      ('speech_pathologist', 'Speech Pathologist', 'professional', 'Allied health', 330),
      ('dietitian', 'Dietitian', 'professional', 'Allied health', 340),
      ('podiatrist', 'Podiatrist', 'professional', 'Allied health', 350),
      ('lifestyle_coordinator', 'Lifestyle / Activities Coordinator', 'professional', 'Lifestyle and wellbeing', 410),
      ('diversional_therapist', 'Diversional Therapist', 'professional', 'Lifestyle and wellbeing', 420),
      ('pastoral_care', 'Pastoral Care Worker', 'professional', 'Lifestyle and wellbeing', 430),
      ('chef_cook', 'Chef / Cook', 'professional', 'Hospitality and support', 510),
      ('kitchen_hand', 'Kitchen Hand / Food Services', 'professional', 'Hospitality and support', 520),
      ('cleaner', 'Cleaner / Environmental Services', 'professional', 'Hospitality and support', 530),
      ('laundry', 'Laundry', 'professional', 'Hospitality and support', 540),
      ('maintenance_officer', 'Maintenance Officer', 'professional', 'Hospitality and support', 550),
      ('driver', 'Driver / Transport', 'professional', 'Hospitality and support', 560),
      ('admin_reception', 'Administration / Reception', 'professional', 'Hospitality and support', 570),
      ('after_hours_coordinator', 'After-hours Coordinator', 'operational', 'Shift responsibilities', 610),
      ('on_call_manager', 'On-call Manager', 'operational', 'Shift responsibilities', 620),
      ('fire_warden', 'Fire / Emergency Warden', 'operational', 'Shift responsibilities', 630),
      ('first_aid_officer', 'First Aid Officer', 'operational', 'Shift responsibilities', 640)
    ) as v(key, label, kind, grp, sort)
  on conflict (org_id, key) do nothing;
$$;

-- Is this person, right now, an authorised member of a role that may receive a random phone? (Same rule for agency and permanent staff.)
create function public._staff_random_eligible(p_staff uuid, p_now timestamptz) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public._staff_roles_now(p_staff, p_now) r join public.job_roles jr on jr.id = r.role_id where jr.random_pool);
$$;

-- Pool phones are for random-eligible staff only (and, for role pools, only the listed roles). Dedicated/restricted rules are unchanged.
create or replace function public._allocation_decision(p_staff uuid, p_asset uuid, p_now timestamptz) returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  a public.asset_allocations;
  t uuid := public._temp_holder(p_asset, p_now);
begin
  if t is not null then return case when t = p_staff then 'ok' else 'not_allocated' end; end if;
  select * into a from public.asset_allocations where asset_id = p_asset;
  if a.asset_id is null then return 'ok'; end if;
  if a.mode in ('dedicated', 'restricted') then
    if exists (select 1 from public.allocation_subjects s where s.asset_id = p_asset
                and (s.staff_id = p_staff or s.role_id in (select role_id from public._staff_roles_now(p_staff, p_now)))) then return 'ok'; end if;
    return 'not_allocated';
  end if;
  if not exists (select 1 from public.allocation_pools p where p.id = a.pool_id and p.active) then return 'not_allocated'; end if;
  if not public._staff_random_eligible(p_staff, p_now) then return 'not_allocated'; end if;
  if exists (select 1 from public.allocation_pools p where p.id = a.pool_id and p.is_open) then return 'ok'; end if;
  if exists (select 1 from public.pool_roles pr where pr.pool_id = a.pool_id and pr.role_id in (select role_id from public._staff_roles_now(p_staff, p_now))) then return 'ok'; end if;
  return 'not_allocated';
end;
$$;

create or replace function public._allocate_phone(p_staff uuid, p_now timestamptz)
returns table (asset_id uuid, policy text, pool_id uuid, fail_code text)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.staff;
  r record;
  v_has_dedicated boolean;
  v_eligible boolean := false;
  v_random boolean := public._staff_random_eligible(p_staff, p_now);
begin
  select * into s from public.staff where id = p_staff;

  -- 1. a manager-authorised temporary assignment
  for r in select t.asset_id from public.allocation_temp t join public.assets a on a.id = t.asset_id
            where t.staff_id = p_staff and t.revoked_at is null and t.starts_at <= p_now and p_now < t.ends_at and a.facility_id = s.facility_id
            order by t.created_at loop
    v_eligible := true;
    perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
    if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
      return query select r.asset_id, 'temporary'::text, null::uuid, null::text; return;
    end if;
  end loop;

  -- 2-4. dedicated to this person, then to a role they hold now. Never replaced by a random phone.
  select exists (select 1 from public._dock_candidates(p_staff, p_now)) into v_has_dedicated;
  if v_has_dedicated then
    for r in select c.asset_id, c.policy from public._dock_candidates(p_staff, p_now) c join public.assets a on a.id = c.asset_id order by c.tier, a.name loop
      perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
      if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
        return query select r.asset_id, r.policy, null::uuid, null::text; return;
      end if;
    end loop;
    return query select null::uuid, null::text, null::uuid, 'dedicated_unavailable'::text; return;
  end if;

  -- 5. random pool: random-eligible staff only
  if not v_random then
    return query select null::uuid, null::text, null::uuid, 'not_configured'::text; return;
  end if;
  for r in select al.asset_id, p.id as pool_id, p.is_open
             from public.asset_allocations al join public.allocation_pools p on p.id = al.pool_id and p.active
            where al.mode = 'pool' and al.facility_id = s.facility_id
              and (p.is_open or exists (select 1 from public.pool_roles pr where pr.pool_id = p.id
                                         and pr.role_id in (select rn.role_id from public._staff_roles_now(p_staff, p_now) rn)))
            order by p.is_open, random() loop
    v_eligible := true;
    perform 1 from public.assets a where a.id = r.asset_id for update skip locked;
    if found and public._asset_allocatable(r.asset_id, p_staff, p_now) then
      return query select r.asset_id, case when r.is_open then 'general_pool' else 'shared_pool' end, r.pool_id, null::text; return;
    end if;
  end loop;
  return query select null::uuid, null::text, null::uuid, case when v_eligible then 'no_phone_available' else 'not_configured' end;
end;
$$;

-- Allocation settings: owners and facility managers only (facility managers are limited to facilities they are granted, by _require_permission).
delete from public.role_permissions where role = 'org_admin' and permission = 'manage_allocation';

revoke all on function public._staff_random_eligible(uuid, timestamptz) from public, anon, authenticated, service_role;
