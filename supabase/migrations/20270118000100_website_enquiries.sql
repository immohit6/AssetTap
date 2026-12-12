-- Website enquiries (demo requests, general questions, multi-site quotes) sent from the public marketing site.
-- The browser never touches this table: the site posts to /api/enquiry, the server validates and rate-limits, then calls record_website_enquiry
-- with the service role. Only platform staff can read the list. Additive and forward-only.

create table public.website_enquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  enquiry_type text not null check (enquiry_type in ('demo', 'general', 'multi_site')),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 5 and 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'),
  organisation text not null check (char_length(organisation) between 1 and 150),
  message text not null default '' check (char_length(message) <= 2000),
  plan_hint text check (plan_hint is null or char_length(plan_hint) <= 60),
  equipment_count integer check (equipment_count is null or equipment_count between 1 and 1000000),
  facility_count integer check (facility_count is null or facility_count between 1 and 10000),
  source_path text check (source_path is null or char_length(source_path) <= 120),
  status text not null default 'new' check (status in ('new', 'read', 'replied', 'spam')),
  handled_at timestamptz
);
create index website_enquiries_recent on public.website_enquiries (created_at desc);
alter table public.website_enquiries enable row level security;
revoke all on public.website_enquiries from public, anon, authenticated, service_role;

-- Stores one enquiry. Server only. Re-checks every limit (the route has already done so) and refuses to take more than 300 a day, so a flood cannot fill the database.
create function public.record_website_enquiry(p_type text, p_name text, p_email text, p_org text, p_message text, p_plan text, p_equipment integer, p_facilities integer, p_source text)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid; v_clean text := '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]';
begin
  if (select count(*) from public.website_enquiries where created_at > now() - interval '24 hours') >= 300 then
    raise exception 'Enquiry limit reached' using errcode = '53400';
  end if;
  insert into public.website_enquiries (enquiry_type, name, email, organisation, message, plan_hint, equipment_count, facility_count, source_path)
  values (p_type,
          btrim(regexp_replace(coalesce(p_name, ''), v_clean, '', 'g')),
          lower(btrim(coalesce(p_email, ''))),
          btrim(regexp_replace(coalesce(p_org, ''), v_clean, '', 'g')),
          btrim(regexp_replace(coalesce(p_message, ''), v_clean, '', 'g')),
          nullif(btrim(regexp_replace(coalesce(p_plan, ''), v_clean, '', 'g')), ''),
          p_equipment, p_facilities,
          nullif(btrim(regexp_replace(coalesce(p_source, ''), v_clean, '', 'g')), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- The owner console list: newest first, platform staff only.
create function public.platform_list_website_enquiries(p_limit integer default 100)
returns table (id uuid, created_at timestamptz, enquiry_type text, name text, email text, organisation text, message text, plan_hint text,
               equipment_count integer, facility_count integer, source_path text, status text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public._platform_can('view_customers') then raise exception 'Not authorised' using errcode = '42501'; end if;
  return query select e.id, e.created_at, e.enquiry_type, e.name, e.email, e.organisation, e.message, e.plan_hint, e.equipment_count, e.facility_count, e.source_path, e.status
    from public.website_enquiries e order by e.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- Marks an enquiry read, replied or spam. Audited. Platform owner or service administrator.
create function public.platform_set_website_enquiry_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public._platform_can('view_customers') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_status not in ('new', 'read', 'replied', 'spam') then raise exception 'Unknown status'; end if;
  update public.website_enquiries set status = p_status, handled_at = case when p_status = 'new' then null else now() end where id = p_id;
  if not found then raise exception 'Enquiry not found'; end if;
  perform public._platform_log('website_enquiry_status', p_id::text, null, p_status, null);
end;
$$;

revoke all on function public.record_website_enquiry(text, text, text, text, text, text, integer, integer, text), public.platform_list_website_enquiries(integer),
  public.platform_set_website_enquiry_status(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.record_website_enquiry(text, text, text, text, text, text, integer, integer, text) to service_role;
grant execute on function public.platform_list_website_enquiries(integer), public.platform_set_website_enquiry_status(uuid, text) to authenticated;
