-- AssetTap platform operator view (additive). For the people who RUN AssetTap, not for customers.
-- Operators are designated ONLY by SQL (insert into platform_admins), never through the app. They must have a verified
-- authenticator AND be signed in with its code. The overview returns counts and plan state only: no staff names,
-- no Employee IDs, no manager emails, no equipment names, nothing a resident could be tied to.
-- Every look is written to an append-only operator log.

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.platform_audit_log (
  id bigint generated always as identity primary key,
  actor_user_id uuid not null,
  action text not null check (action in ('overview_viewed')),
  detail text check (detail is null or char_length(detail) <= 200),
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
alter table public.platform_audit_log enable row level security;
-- No policies: no app role can read or write either table directly.
revoke all on public.platform_admins, public.platform_audit_log from public, anon, authenticated, service_role;
revoke all on sequence public.platform_audit_log_id_seq from public, anon, authenticated, service_role;

create function public._platform_audit_immutable() returns trigger language plpgsql set search_path = public, pg_temp
as $$ begin raise exception 'platform_audit_log is append-only'; end; $$;
create trigger platform_audit_no_change before update or delete on public.platform_audit_log for each row execute function public._platform_audit_immutable();
create trigger platform_audit_no_truncate before truncate on public.platform_audit_log for each statement execute function public._platform_audit_immutable();

create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.platform_admins p where p.user_id = (select auth.uid()))
     and exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified')
     and coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2';
$$;

create function public.platform_overview() returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row order by row ->> 'created_at' desc), '[]'::jsonb) into v from (
    select jsonb_build_object(
      'org_id', o.id, 'name', o.name, 'created_at', o.created_at,
      'plan_key', coalesce(b.plan_key, 'pilot'), 'status', coalesce(b.status, 'none'),
      'facilities', (select count(*) from public.facilities f where f.org_id = o.id),
      'assets', (select count(*) from public.assets a where a.org_id = o.id and a.status <> 'retired'),
      'staff', (select count(*) from public.staff s where s.org_id = o.id and s.active),
      'out_now', (select count(*) from public.custody c where c.org_id = o.id and c.returned_at is null),
      'last_activity', (select max(e.created_at) from public.asset_events e where e.org_id = o.id)
    ) as row
    from public.organizations o left join public.org_billing b on b.org_id = o.id
    order by o.created_at desc limit 500
  ) q;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'overview_viewed', null);
  return v;
end;
$$;

revoke all on function public._platform_audit_immutable(), public.is_platform_admin(), public.platform_overview() from public, anon, authenticated, service_role;
grant execute on function public.is_platform_admin(), public.platform_overview() to authenticated;
