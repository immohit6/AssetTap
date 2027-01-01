-- The addresses AssetTap's own emails are sent from, in three groups the owner asked for: staff emails, admin emails and promotional emails
-- (the owner adds the email provider later; each is a "from" address and display name).
-- Private: none can ever be shown publicly, and they hold only an address and a display name, never a password or key.
-- Additive and forward-only. The earlier migration is not edited: the owner-edit function is replaced, which keeps its grants.
alter table public.company_profile add column staff_email text, add column staff_name text, add column admin_email text, add column admin_name text,
  add column promo_email text, add column promo_name text;

create or replace function public.platform_set_company_profile(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.company_profile; o public.company_profile; k text; changed text[] := '{}'; pf text[]; x text;
  keys constant text[] := array['legal_name', 'trading_name', 'abn', 'acn', 'gst_registered', 'sales_email', 'support_email', 'privacy_email', 'accounts_email',
    'phone', 'phone_hours', 'address_line', 'address_suburb', 'address_state', 'address_postcode', 'governing_law_state', 'public_fields',
    'staff_email', 'staff_name', 'admin_email', 'admin_name', 'promo_email', 'promo_name'];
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
  if p ? 'staff_email' then v.staff_email := public._clean_company_email(p ->> 'staff_email', 'Staff sending email'); end if;
  if p ? 'staff_name' then v.staff_name := public._clean_line(p ->> 'staff_name', 'Staff sender name', 80); end if;
  if p ? 'admin_email' then v.admin_email := public._clean_company_email(p ->> 'admin_email', 'Admin sending email'); end if;
  if p ? 'admin_name' then v.admin_name := public._clean_line(p ->> 'admin_name', 'Admin sender name', 80); end if;
  if p ? 'promo_email' then v.promo_email := public._clean_company_email(p ->> 'promo_email', 'Promotions sending email'); end if;
  if p ? 'promo_name' then v.promo_name := public._clean_line(p ->> 'promo_name', 'Promotions sender name', 80); end if;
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
    staff_email = v.staff_email, staff_name = v.staff_name, admin_email = v.admin_email, admin_name = v.admin_name, promo_email = v.promo_email, promo_name = v.promo_name,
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

create or replace function public.company_contacts() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select jsonb_strip_nulls(jsonb_build_object('sales_email', sales_email, 'support_email', support_email, 'privacy_email', privacy_email,
    'legal_name', legal_name, 'trading_name', trading_name, 'abn', abn, 'gst_registered', gst_registered, 'governing_law_state', governing_law_state,
    'phone', phone, 'accounts_email', accounts_email, 'staff_email', staff_email, 'staff_name', staff_name,
    'admin_email', admin_email, 'admin_name', admin_name, 'promo_email', promo_email, 'promo_name', promo_name)) from public.company_profile), '{}'::jsonb);
$$;

revoke all on function public.platform_set_company_profile(jsonb), public.company_contacts() from public, anon, authenticated, service_role;
grant execute on function public.platform_set_company_profile(jsonb) to authenticated;
grant execute on function public.company_contacts() to service_role;
