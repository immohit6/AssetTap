-- Company details and the Terms / Privacy text, both edited by the platform owner in the owner portal.
--
-- Company details: one row. The owner chooses which fields are public (the website and the app's help links read only those).
-- Legal text: the owner saves a draft, then publishes it as a named, dated version. A published version can never be edited or deleted.
-- Publishing text does not by itself make customers accept it: acceptance is a separate choice per version, because the checkout
-- tick-box is a screen the design agent builds. Everything is owner-only, audited, and needs a fresh authenticator code to change.
-- Additive and forward-only.

-- ---------------------------------------------------------------------------------------------------------------------
-- Checks for Australian business numbers
-- ---------------------------------------------------------------------------------------------------------------------
-- ABN: 11 digits; subtract 1 from the first digit, weight the digits 10,1,3,5,7,9,11,13,15,17,19; the total must divide by 89.
create function public._valid_abn(p text) returns boolean language plpgsql immutable set search_path = pg_temp as $$
declare d text := regexp_replace(coalesce(p, ''), '[[:space:]]', '', 'g'); w integer[] := array[10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19]; s integer := 0; i integer;
begin
  if d !~ '^[0-9]{11}$' then return false; end if;
  for i in 1..11 loop s := s + (substr(d, i, 1)::integer - case when i = 1 then 1 else 0 end) * w[i]; end loop;
  return s % 89 = 0;
end; $$;

-- ACN: 9 digits; weight the first eight 8..1; the ninth is (10 - total mod 10) mod 10.
create function public._valid_acn(p text) returns boolean language plpgsql immutable set search_path = pg_temp as $$
declare d text := regexp_replace(coalesce(p, ''), '[[:space:]]', '', 'g'); s integer := 0; i integer;
begin
  if d !~ '^[0-9]{9}$' then return false; end if;
  for i in 1..8 loop s := s + substr(d, i, 1)::integer * (9 - i); end loop;
  return (10 - s % 10) % 10 = substr(d, 9, 1)::integer;
end; $$;

-- Australian phone numbers: 02/03/07/08 landlines and 04 mobiles are stored as +61..., and 13/1300/1800 numbers as plain digits.
create function public._clean_au_phone(p text) returns text language plpgsql immutable set search_path = pg_temp as $$
declare d text := regexp_replace(coalesce(p, ''), '[[:space:]().-]', '', 'g');
begin
  if d ~ '^0[2-478][0-9]{8}$' then return '+61' || substr(d, 2); end if;
  if d ~ '^\+61[2-478][0-9]{8}$' then return d; end if;
  if d ~ '^(1300|1800)[0-9]{6}$' or d ~ '^13[0-9]{4}$' then return d; end if;
  raise exception 'Enter an Australian phone number, such as 03 9000 0000, 0400 000 000 or 1300 000 000' using errcode = '22023';
end; $$;

create function public._clean_line(p text, p_label text, p_max integer) returns text language plpgsql immutable set search_path = pg_temp as $$
declare v text := btrim(regexp_replace(coalesce(p, ''), '[\x00-\x1F\x7F]', ' ', 'g'));
begin
  if v = '' then return null; end if;
  if char_length(v) > p_max then raise exception '% is too long (at most % characters)', p_label, p_max using errcode = '22023'; end if;
  if v ~ '[<>]' then raise exception '% cannot contain < or >', p_label using errcode = '22023'; end if;
  return v;
end; $$;

create function public._clean_company_email(p text, p_label text) returns text language plpgsql immutable set search_path = pg_temp as $$
declare v text := lower(btrim(coalesce(p, '')));
begin
  if v = '' then return null; end if;
  if char_length(v) > 254 or v !~ '^[^[:space:]@<>,;"]+@[^[:space:]@<>,;"]+\.[^[:space:]@<>,;"]{2,}$' then
    raise exception '% is not a valid email address', p_label using errcode = '22023';
  end if;
  return v;
end; $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Company details (a single row)
-- ---------------------------------------------------------------------------------------------------------------------
create table public.company_profile (
  singleton boolean primary key default true check (singleton),
  legal_name text, trading_name text,
  abn text check (abn is null or public._valid_abn(abn)),
  acn text check (acn is null or public._valid_acn(acn)),
  gst_registered boolean not null default false,
  sales_email text, support_email text, privacy_email text, accounts_email text,
  phone text, phone_hours text,
  address_line text, address_suburb text,
  address_state text check (address_state is null or address_state in ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')),
  address_postcode text check (address_postcode is null or address_postcode ~ '^[0-9]{4}$'),
  governing_law_state text check (governing_law_state is null or governing_law_state in ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')),
  public_fields text[] not null default '{}'
    check (public_fields <@ array['legal_name', 'trading_name', 'abn', 'acn', 'gst_registered', 'sales_email', 'support_email', 'privacy_email',
                                  'phone', 'phone_hours', 'address', 'governing_law_state']),
  version integer not null default 0,
  updated_at timestamptz, updated_by uuid
);
alter table public.company_profile enable row level security;
revoke all on public.company_profile from public, anon, authenticated, service_role;

-- Owner reads the whole record.
create function public.platform_get_company_profile() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.company_profile;
begin
  if not public._platform_can('manage_company') then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into v from public.company_profile;
  if v.singleton is null then return jsonb_build_object('version', 0, 'public_fields', '[]'::jsonb, 'gst_registered', false); end if;
  return to_jsonb(v) - 'singleton' - 'updated_by';
end; $$;

-- Owner changes any of the fields. p is a JSON object: a key that is present is set (an empty value clears it), a key that is absent is left alone.
create function public.platform_set_company_profile(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.company_profile; o public.company_profile; k text; changed text[] := '{}'; pf text[]; x text;
  keys constant text[] := array['legal_name', 'trading_name', 'abn', 'acn', 'gst_registered', 'sales_email', 'support_email', 'privacy_email', 'accounts_email',
    'phone', 'phone_hours', 'address_line', 'address_suburb', 'address_state', 'address_postcode', 'governing_law_state', 'public_fields'];
begin
  if not public._platform_can('manage_company') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop
    if not (k = any (keys)) then raise exception 'Unknown field %', k using errcode = '22023'; end if;
  end loop;
  insert into public.company_profile (singleton) values (true) on conflict (singleton) do nothing;
  select * into o from public.company_profile for update;
  v := o;
  if p ? 'legal_name' then v.legal_name := public._clean_line(p ->> 'legal_name', 'Legal name', 120); end if;
  if p ? 'trading_name' then v.trading_name := public._clean_line(p ->> 'trading_name', 'Trading name', 120); end if;
  if p ? 'abn' then
    x := regexp_replace(coalesce(p ->> 'abn', ''), '[[:space:]]', '', 'g');
    if x = '' then v.abn := null; elsif public._valid_abn(x) then v.abn := x; else raise exception 'That ABN does not pass the ABN check. Check the 11 digits.' using errcode = '22023'; end if;
  end if;
  if p ? 'acn' then
    x := regexp_replace(coalesce(p ->> 'acn', ''), '[[:space:]]', '', 'g');
    if x = '' then v.acn := null; elsif public._valid_acn(x) then v.acn := x; else raise exception 'That ACN does not pass the ACN check. Check the 9 digits.' using errcode = '22023'; end if;
  end if;
  if p ? 'gst_registered' then
    if jsonb_typeof(p -> 'gst_registered') <> 'boolean' then raise exception 'GST registered must be yes or no' using errcode = '22023'; end if;
    v.gst_registered := (p ->> 'gst_registered')::boolean;
  end if;
  if p ? 'sales_email' then v.sales_email := public._clean_company_email(p ->> 'sales_email', 'Sales email'); end if;
  if p ? 'support_email' then v.support_email := public._clean_company_email(p ->> 'support_email', 'Support email'); end if;
  if p ? 'privacy_email' then v.privacy_email := public._clean_company_email(p ->> 'privacy_email', 'Privacy email'); end if;
  if p ? 'accounts_email' then v.accounts_email := public._clean_company_email(p ->> 'accounts_email', 'Accounts email'); end if;
  if p ? 'phone' then x := btrim(coalesce(p ->> 'phone', '')); v.phone := case when x = '' then null else public._clean_au_phone(x) end; end if;
  if p ? 'phone_hours' then v.phone_hours := public._clean_line(p ->> 'phone_hours', 'Opening hours', 80); end if;
  if p ? 'address_line' then v.address_line := public._clean_line(p ->> 'address_line', 'Street address', 100); end if;
  if p ? 'address_suburb' then v.address_suburb := public._clean_line(p ->> 'address_suburb', 'Suburb', 60); end if;
  if p ? 'address_state' then x := upper(btrim(coalesce(p ->> 'address_state', ''))); v.address_state := nullif(x, ''); end if;
  if p ? 'address_postcode' then x := btrim(coalesce(p ->> 'address_postcode', '')); v.address_postcode := nullif(x, ''); end if;
  if p ? 'governing_law_state' then x := upper(btrim(coalesce(p ->> 'governing_law_state', ''))); v.governing_law_state := nullif(x, ''); end if;
  if p ? 'public_fields' then
    if jsonb_typeof(p -> 'public_fields') <> 'array' then raise exception 'Public fields must be a list' using errcode = '22023'; end if;
    select coalesce(array_agg(distinct e), '{}') into pf from jsonb_array_elements_text(p -> 'public_fields') e;
    v.public_fields := pf;
  end if;
  -- the public email can be changed but never removed, so the website always has a way to reach the company
  if o.sales_email is not null and v.sales_email is null then raise exception 'The sales email can be changed but not removed' using errcode = '22023'; end if;
  -- a field cannot be public while it is empty
  select coalesce(array_agg(f), '{}') into v.public_fields from unnest(v.public_fields) f
   where case f when 'address' then v.address_line is not null or v.address_suburb is not null
                when 'gst_registered' then true
                else (to_jsonb(v) ->> f) is not null end;
  update public.company_profile set legal_name = v.legal_name, trading_name = v.trading_name, abn = v.abn, acn = v.acn, gst_registered = v.gst_registered,
    sales_email = v.sales_email, support_email = v.support_email, privacy_email = v.privacy_email, accounts_email = v.accounts_email,
    phone = v.phone, phone_hours = v.phone_hours, address_line = v.address_line, address_suburb = v.address_suburb, address_state = v.address_state,
    address_postcode = v.address_postcode, governing_law_state = v.governing_law_state, public_fields = v.public_fields,
    version = o.version + 1, updated_at = now(), updated_by = (select auth.uid())
   where singleton;
  foreach k in array keys loop
    if (to_jsonb(o) -> k) is distinct from (to_jsonb(v) -> k) then
      changed := changed || k;
      perform public._platform_log('company_profile_set', k, to_jsonb(o) ->> k, to_jsonb(v) ->> k, null);
    end if;
  end loop;
  return jsonb_build_object('changed', to_jsonb(changed), 'version', o.version + 1);
end; $$;

-- What the public website and the app's help links may show: only the fields the owner marked public. Server only.
create function public.public_company_profile() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.company_profile; r jsonb := '{}'::jsonb; f text;
begin
  select * into v from public.company_profile;
  if v.singleton is null then return '{}'::jsonb; end if;
  foreach f in array v.public_fields loop
    if f = 'address' then
      r := r || jsonb_build_object('address', jsonb_strip_nulls(jsonb_build_object('line', v.address_line, 'suburb', v.address_suburb, 'state', v.address_state, 'postcode', v.address_postcode)));
    else
      r := r || jsonb_build_object(f, to_jsonb(v) -> f);
    end if;
  end loop;
  return jsonb_strip_nulls(r) || jsonb_build_object('version', v.version);
end; $$;

-- The details the app itself needs regardless of what is public (for example the support email in a customer's billing page). Server only.
create function public.company_contacts() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select jsonb_strip_nulls(jsonb_build_object('sales_email', sales_email, 'support_email', support_email, 'privacy_email', privacy_email,
    'legal_name', legal_name, 'trading_name', trading_name, 'abn', abn, 'gst_registered', gst_registered, 'governing_law_state', governing_law_state,
    'phone', phone, 'accounts_email', accounts_email)) from public.company_profile), '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Terms of service and Privacy Policy text
-- ---------------------------------------------------------------------------------------------------------------------
create table public.legal_drafts (
  doc text primary key check (doc in ('terms', 'privacy')),
  body text not null check (char_length(body) <= 200000),
  updated_at timestamptz not null default now(), updated_by uuid
);
create table public.legal_documents (
  doc text not null, version text not null,
  body text not null check (char_length(body) between 200 and 200000),
  requires_acceptance boolean not null default false,
  published_by uuid, published_at timestamptz not null default now(),
  primary key (doc, version),
  foreign key (doc, version) references public.legal_versions (doc, version)
);
alter table public.legal_drafts enable row level security;
alter table public.legal_documents enable row level security;
revoke all on public.legal_drafts, public.legal_documents from public, anon, authenticated, service_role;
create trigger legal_documents_no_change before update or delete on public.legal_documents for each row execute function public.legal_immutable();
create trigger legal_documents_no_truncate before truncate on public.legal_documents for each statement execute function public.legal_immutable();

-- Customers are only asked to accept a version when the owner chose that at publish time. Versions put in by SQL (before this feature) keep
-- their original behaviour: published means required.
create or replace function public.legal_current(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_object_agg(doc, version), '{}'::jsonb)
    from (select distinct on (v.doc) v.doc, v.version
            from public.legal_versions v left join public.legal_documents d on d.doc = v.doc and d.version = v.version
           where v.effective_from <= p_now and coalesce(d.requires_acceptance, true)
           order by v.doc, v.effective_from desc, v.created_at desc) c;
$$;

create function public.platform_save_legal_draft(p_doc text, p_body text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_body text := regexp_replace(replace(coalesce(p_body, ''), E'\r', ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g');
begin
  if not public._platform_can('manage_company') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_doc not in ('terms', 'privacy') then raise exception 'Unknown document' using errcode = '22023'; end if;
  if char_length(v_body) > 200000 then raise exception 'That text is too long' using errcode = '22023'; end if;
  insert into public.legal_drafts (doc, body, updated_by) values (p_doc, v_body, (select auth.uid()))
  on conflict (doc) do update set body = excluded.body, updated_at = now(), updated_by = excluded.updated_by;
  perform public._platform_log('legal_draft_saved', p_doc, null, char_length(v_body)::text || ' characters', null);
end; $$;

create function public.platform_get_legal(p_doc text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._platform_can('manage_company') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_doc not in ('terms', 'privacy') then raise exception 'Unknown document' using errcode = '22023'; end if;
  return jsonb_build_object(
    'draft', (select jsonb_build_object('body', body, 'updated_at', updated_at) from public.legal_drafts where doc = p_doc),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'effective_from', v.effective_from, 'published_at', coalesce(d.published_at, v.created_at),
                   'has_text', d.version is not null, 'requires_acceptance', coalesce(d.requires_acceptance, true)) order by v.effective_from desc, v.created_at desc)
                 from public.legal_versions v left join public.legal_documents d on d.doc = v.doc and d.version = v.version where v.doc = p_doc), '[]'::jsonb));
end; $$;

create function public.platform_get_legal_version(p_doc text, p_version text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._platform_can('manage_company') then raise exception 'Not authorised' using errcode = '42501'; end if;
  return (select body from public.legal_documents where doc = p_doc and version = p_version);
end; $$;

-- Publishes the saved draft as a named version. The text is copied, so later draft edits never change what was published.
create function public.platform_publish_legal(p_doc text, p_version text, p_effective_from timestamptz, p_requires_acceptance boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_body text;
begin
  if not public._platform_can('manage_company') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if p_doc not in ('terms', 'privacy') then raise exception 'Unknown document' using errcode = '22023'; end if;
  if p_version is null or p_version !~ '^[A-Za-z0-9._-]{1,40}$' then raise exception 'The version name can use letters, numbers, dots, dashes and underscores (up to 40)' using errcode = '22023'; end if;
  if p_effective_from is null or p_effective_from < now() - interval '1 day' then raise exception 'Choose an effective date from today onwards' using errcode = '22023'; end if;
  if p_requires_acceptance is null then raise exception 'Choose whether customers must accept this version' using errcode = '22023'; end if;
  select body into v_body from public.legal_drafts where doc = p_doc;
  if v_body is null or char_length(v_body) < 200 then raise exception 'Save the text first (at least 200 characters)' using errcode = '22023'; end if;
  if exists (select 1 from public.legal_versions where doc = p_doc and version = p_version) then raise exception 'That version name is already used' using errcode = '23505'; end if;
  insert into public.legal_versions (doc, version, effective_from) values (p_doc, p_version, p_effective_from);
  insert into public.legal_documents (doc, version, body, requires_acceptance, published_by) values (p_doc, p_version, v_body, p_requires_acceptance, (select auth.uid()));
  perform public._platform_log('legal_published', p_doc || ' ' || p_version, null, 'effective ' || to_char(p_effective_from at time zone 'UTC', 'YYYY-MM-DD') ||
    case when p_requires_acceptance then ', acceptance required' else ', display only' end, null);
end; $$;

-- The text in force now, for the public pages. Server only.
create function public.public_legal_document(p_doc text, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select (select jsonb_build_object('version', d.version, 'effective_from', v.effective_from, 'body', d.body)
            from public.legal_versions v join public.legal_documents d on d.doc = v.doc and d.version = v.version
           where v.doc = p_doc and v.effective_from <= p_now
           order by v.effective_from desc, v.created_at desc limit 1);
$$;

revoke all on function public._valid_abn(text), public._valid_acn(text), public._clean_au_phone(text), public._clean_line(text, text, integer),
  public._clean_company_email(text, text), public.platform_get_company_profile(), public.platform_set_company_profile(jsonb), public.public_company_profile(),
  public.company_contacts(), public.platform_save_legal_draft(text, text), public.platform_get_legal(text), public.platform_get_legal_version(text, text),
  public.platform_publish_legal(text, text, timestamptz, boolean), public.public_legal_document(text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.platform_get_company_profile(), public.platform_set_company_profile(jsonb), public.platform_save_legal_draft(text, text),
  public.platform_get_legal(text), public.platform_get_legal_version(text, text), public.platform_publish_legal(text, text, timestamptz, boolean) to authenticated;
grant execute on function public.public_company_profile(), public.company_contacts(), public.public_legal_document(text, timestamptz) to service_role;
