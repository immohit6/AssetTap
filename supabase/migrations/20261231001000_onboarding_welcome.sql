-- AssetTap: manager welcome page and getting-started checklist (additive).
-- Progress is saved per organisation, so any manager can pick up where another left off. Most steps are worked out from real data
-- (staff added, equipment added, first collection); a few can only be confirmed by a person (facility settings checked, labels
-- printed) or skipped when they do not apply (allocation rules, tablets and docks). Progress never grants anything: every screen
-- it points to keeps its own permission checks.

create table public.onboarding_progress (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  welcome_seen_at timestamptz,
  facility_confirmed_at timestamptz,
  labels_done_at timestamptz,
  allocation_done_at timestamptz,     -- set up, or marked "not needed"
  kiosk_done_at timestamptz,          -- set up, or marked "not needed"
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.onboarding_progress enable row level security;
revoke all on public.onboarding_progress from public, anon, authenticated, service_role;

-- The checklist for the caller's organisation, with each step's state. Anyone who can view the organisation may read it.
create function public.get_onboarding(p_org uuid, p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  p public.onboarding_progress;
  v_staff boolean; v_assets boolean; v_tracked boolean; v_kiosk boolean;
  v_steps jsonb;
  v_done integer;
begin
  perform public._require_permission(p_org, p_facility, 'view');
  select * into p from public.onboarding_progress where org_id = p_org;
  v_staff := exists (select 1 from public.staff s where s.org_id = p_org);
  v_assets := exists (select 1 from public.assets a where a.org_id = p_org);
  v_tracked := exists (select 1 from public.asset_events e where e.org_id = p_org and e.type = 'collected');
  v_kiosk := exists (select 1 from public.kiosks k where k.org_id = p_org and k.revoked_at is null);
  v_steps := jsonb_build_array(
    jsonb_build_object('key', 'facility', 'done', p.facility_confirmed_at is not null),
    jsonb_build_object('key', 'staff', 'done', v_staff),
    jsonb_build_object('key', 'equipment', 'done', v_assets),
    jsonb_build_object('key', 'labels', 'done', p.labels_done_at is not null),
    jsonb_build_object('key', 'allocation', 'done', p.allocation_done_at is not null),
    jsonb_build_object('key', 'kiosk', 'done', v_kiosk or p.kiosk_done_at is not null),
    jsonb_build_object('key', 'tracking', 'done', v_tracked));
  select count(*) into v_done from jsonb_array_elements(v_steps) x where (x ->> 'done')::boolean;
  return jsonb_build_object('steps', v_steps, 'done', v_done, 'total', jsonb_array_length(v_steps),
    'welcome_seen', p.welcome_seen_at is not null, 'completed', v_done = jsonb_array_length(v_steps) or p.completed_at is not null);
end;
$$;

-- Saves one manual step (or that the welcome page was seen, or that the whole guide is finished).
create function public.mark_onboarding(p_org uuid, p_facility uuid, p_step text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public._require_permission(p_org, p_facility, 'view');
  if p_step in ('facility', 'labels', 'allocation', 'kiosk', 'completed') then
    -- Steps that confirm set-up are for people who can manage the facility; seeing the welcome page is for everyone.
    begin
      perform public._require_permission(p_org, p_facility, 'manage_assets');
    exception when insufficient_privilege then
      perform public._require_permission(p_org, p_facility, 'manage_staff');
    end;
  elsif p_step <> 'welcome' then
    raise exception 'Unknown step';
  end if;
  insert into public.onboarding_progress (org_id) values (p_org) on conflict (org_id) do nothing;
  update public.onboarding_progress set
    welcome_seen_at = case when p_step = 'welcome' then coalesce(welcome_seen_at, now()) else welcome_seen_at end,
    facility_confirmed_at = case when p_step = 'facility' then coalesce(facility_confirmed_at, now()) else facility_confirmed_at end,
    labels_done_at = case when p_step = 'labels' then coalesce(labels_done_at, now()) else labels_done_at end,
    allocation_done_at = case when p_step = 'allocation' then coalesce(allocation_done_at, now()) else allocation_done_at end,
    kiosk_done_at = case when p_step = 'kiosk' then coalesce(kiosk_done_at, now()) else kiosk_done_at end,
    completed_at = case when p_step = 'completed' then coalesce(completed_at, now()) else completed_at end,
    updated_at = now()
   where org_id = p_org;
end;
$$;

-- Organisations that existed before the welcome page are not sent through it: they are already set up.
insert into public.onboarding_progress (org_id, welcome_seen_at, completed_at)
  select o.id, now(), now() from public.organizations o
   where exists (select 1 from public.assets a where a.org_id = o.id) or exists (select 1 from public.staff s where s.org_id = o.id)
  on conflict (org_id) do nothing;

revoke all on function public.get_onboarding(uuid, uuid), public.mark_onboarding(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.get_onboarding(uuid, uuid), public.mark_onboarding(uuid, uuid, text) to authenticated;
