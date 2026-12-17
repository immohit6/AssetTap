-- Audit finding 18: a server-side record of which Terms and Privacy Policy versions each person accepted, enforced before the first payment.
-- Nothing is enforced until the owner publishes approved versions (legal_publish_version, run by the owner per environment): with no published
-- versions, legal_status reports nothing required and checkout behaves exactly as before. The record is append-only evidence, so it is
-- keyed to the sign-in account id (no foreign key, no cascade) and survives organisation deletion by design; it holds no other personal data.

create table public.legal_versions (
  doc text not null check (doc in ('terms', 'privacy')),
  version text not null check (version ~ '^[A-Za-z0-9._-]{1,40}$'),
  effective_from timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (doc, version)
);

create table public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  doc text not null,
  version text not null,
  source text not null check (source in ('signup', 'checkout', 'other')),
  accepted_at timestamptz not null default now(),
  foreign key (doc, version) references public.legal_versions (doc, version),
  unique (user_id, doc, version)
);
create index legal_acceptances_user on public.legal_acceptances (user_id);

alter table public.legal_versions enable row level security;
alter table public.legal_acceptances enable row level security;
revoke all on public.legal_versions, public.legal_acceptances from public, anon, authenticated, service_role;

create function public.legal_immutable() returns trigger language plpgsql set search_path = pg_temp as $$
begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end; $$;
create trigger legal_versions_no_change before update or delete on public.legal_versions for each row execute function public.legal_immutable();
create trigger legal_acceptances_no_change before update or delete on public.legal_acceptances for each row execute function public.legal_immutable();
create trigger legal_versions_no_truncate before truncate on public.legal_versions for each statement execute function public.legal_immutable();
create trigger legal_acceptances_no_truncate before truncate on public.legal_acceptances for each statement execute function public.legal_immutable();

-- The version of each document in force now: the latest one whose effective date has passed. Empty when nothing is published.
create function public.legal_current(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_object_agg(doc, version), '{}'::jsonb)
    from (select distinct on (doc) doc, version from public.legal_versions where effective_from <= p_now order by doc, effective_from desc, created_at desc) c;
$$;

-- Run by the owner (SQL, per environment) once the lawyer has approved the final text.
create function public.legal_publish_version(p_doc text, p_version text, p_effective_from timestamptz) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.legal_versions (doc, version, effective_from) values (p_doc, p_version, p_effective_from);
end; $$;

-- Records that a person accepted the version in force now. The browser never names a version: the server passes the current ones.
create function public.legal_accept_current(p_user uuid, p_source text default 'checkout') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_cur jsonb := public.legal_current(); d text;
begin
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then raise exception 'unknown account' using errcode = '22023'; end if;
  for d in select jsonb_object_keys(v_cur) loop
    insert into public.legal_acceptances (user_id, doc, version, source) values (p_user, d, v_cur ->> d, case when p_source in ('signup', 'checkout') then p_source else 'other' end)
    on conflict (user_id, doc, version) do nothing;
  end loop;
  return v_cur;
end; $$;

-- Which documents in force this person has not accepted. required=false while nothing is published.
create function public.legal_status(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_cur jsonb := public.legal_current(); v_missing jsonb;
begin
  select coalesce(jsonb_agg(k.doc order by k.doc), '[]'::jsonb) into v_missing
    from jsonb_object_keys(v_cur) as k(doc)
   where not exists (select 1 from public.legal_acceptances a where a.user_id = p_user and a.doc = k.doc and a.version = v_cur ->> k.doc);
  return jsonb_build_object('required', v_cur <> '{}'::jsonb, 'current', v_cur, 'missing', v_missing);
end; $$;

revoke all on function public.legal_current(timestamptz), public.legal_publish_version(text, text, timestamptz), public.legal_accept_current(uuid, text), public.legal_status(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.legal_current(timestamptz), public.legal_publish_version(text, text, timestamptz), public.legal_accept_current(uuid, text), public.legal_status(uuid) to service_role;
