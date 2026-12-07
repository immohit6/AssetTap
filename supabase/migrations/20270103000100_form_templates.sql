-- Stage 3 (no-code templates), part 1: the template engine (D-061).
-- A template is a list of fields described as DATA (no code): fixed field types, optional/required, choices, number and rating limits, and
-- "show this field only if an earlier answer equals X". Every template has versions: one editable draft, published versions that are frozen,
-- older ones retired. Whatever uses a template later (inspections, tasks) stores the exact version it used, so changing a template never
-- rewrites history. Global templates belong to the platform owner (starter set); a facility manager may make their own if the plan or an
-- override gives the facility the "form_templates" feature. Additive: nothing reads these tables yet, so nothing existing changes.

insert into public.features (key, name, description, release_status, sort_order, category, state)
  values ('form_templates', 'Custom forms and templates', 'Build checklists and forms without code', 'enabled', 16, 'Operations', 'pilot');
insert into public.plan_features (plan_key, feature_key) values ('pilot', 'form_templates');

insert into public.role_permissions (role, permission) values
  ('owner', 'manage_templates'), ('org_admin', 'manage_templates'), ('facility_manager', 'manage_templates');

-- ------------------------------------------------------------------ tables (no direct access: everything goes through the functions below)
create table public.form_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations (id),
  facility_id uuid references public.facilities (id),
  kind text not null check (kind in ('inspection', 'task', 'checklist', 'fault_report')),
  category text not null check (char_length(category) between 2 and 40),
  name text not null check (char_length(name) between 3 and 80),
  description text not null default '' check (char_length(description) <= 300),
  archived_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  check ((org_id is null and facility_id is null) or (org_id is not null and facility_id is not null))
);
create index form_templates_org_idx on public.form_templates (org_id);
create index form_templates_facility_idx on public.form_templates (facility_id);

create table public.form_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.form_templates (id),
  version integer not null check (version >= 1),
  status text not null check (status in ('draft', 'published', 'retired')),
  definition jsonb not null check (pg_column_size(definition) <= 20000),
  created_by uuid,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (template_id, version)
);
create unique index form_template_versions_one_draft on public.form_template_versions (template_id) where status = 'draft';
create unique index form_template_versions_one_published on public.form_template_versions (template_id) where status = 'published';

create table public.form_template_events (
  id bigint generated always as identity primary key,
  template_id uuid not null references public.form_templates (id),
  version integer,
  action text not null check (action in ('created', 'draft_saved', 'published', 'archived', 'restored', 'copied')),
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create index form_template_events_template_idx on public.form_template_events (template_id, created_at desc);

alter table public.form_templates enable row level security;
alter table public.form_template_versions enable row level security;
alter table public.form_template_events enable row level security;
revoke all on public.form_templates, public.form_template_versions, public.form_template_events from public, anon, authenticated, service_role;
revoke all on sequence public.form_template_events_id_seq from public, anon, authenticated, service_role;
create trigger form_template_events_no_change before update or delete on public.form_template_events for each row execute function public._append_only_ledger();
create trigger form_template_events_no_truncate before truncate on public.form_template_events for each statement execute function public._append_only_ledger();

-- A published or retired version is frozen: the definition never changes, it can only be retired, and it can never be deleted.
create function public._form_version_frozen() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'A published template version cannot be deleted'; end if;
    return old;
  end if;
  if old.status <> 'draft' then
    if new.definition is distinct from old.definition or new.template_id <> old.template_id or new.version <> old.version
       or not (old.status = 'published' and new.status = 'retired') then
      raise exception 'A published template version cannot be changed';
    end if;
  end if;
  return new;
end;
$$;
create trigger form_template_versions_frozen before update or delete on public.form_template_versions for each row execute function public._form_version_frozen();

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled', 'plan_version_migration', 'revenue_viewed',
                    'feature_state_changed', 'feature_edited', 'feature_dependencies_set',
                    'plan_created', 'plan_edited', 'plan_features_set', 'plan_archived', 'plans_reordered',
                    'form_template_created', 'form_template_published', 'form_template_archived'));

-- ------------------------------------------------------------------ the field rules (strict: anything not listed is refused)
-- Returns null when the definition is valid, otherwise a sentence for a person.
create function public._form_definition_error(d jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  f jsonb; k text; t text; o jsonb; seen text[] := '{}'; opt_seen text[]; n integer := 0; ref jsonb; refd jsonb; allowed text[];
  types constant text[] := array['text', 'long_text', 'number', 'yes_no', 'pass_fail', 'single_choice', 'multi_choice', 'date', 'rating'];
begin
  if d is null or jsonb_typeof(d) <> 'object' or exists (select 1 from jsonb_object_keys(d) x where x <> 'fields') then return 'The form must be a list of fields.'; end if;
  if jsonb_typeof(d -> 'fields') <> 'array' then return 'The form must be a list of fields.'; end if;
  if jsonb_array_length(d -> 'fields') not between 1 and 40 then return 'A form needs between 1 and 40 fields.'; end if;
  for f in select value from jsonb_array_elements(d -> 'fields') loop
    n := n + 1;
    if jsonb_typeof(f) <> 'object' then return format('Field %s is not valid.', n); end if;
    if exists (select 1 from jsonb_object_keys(f) x where x not in ('key', 'label', 'type', 'required', 'help', 'options', 'min', 'max', 'show_if')) then
      return format('Field %s has a setting that is not allowed.', n); end if;
    k := f ->> 'key'; t := f ->> 'type';
    if jsonb_typeof(f -> 'key') is distinct from 'string' or k !~ '^[a-z][a-z0-9_]{0,29}$' then return format('Field %s needs a short key (lower case letters, numbers and underscores).', n); end if;
    if k = any (seen) then return format('Two fields share the key "%s".', k); end if;
    if jsonb_typeof(f -> 'label') is distinct from 'string' or char_length(btrim(f ->> 'label')) not between 1 and 120 then return format('Field "%s" needs a label (1 to 120 characters).', k); end if;
    if jsonb_typeof(f -> 'type') is distinct from 'string' or not (t = any (types)) then return format('Field "%s" has an unknown type.', k); end if;
    if f ? 'required' and jsonb_typeof(f -> 'required') <> 'boolean' then return format('Field "%s": required must be yes or no.', k); end if;
    if f ? 'help' and (jsonb_typeof(f -> 'help') <> 'string' or char_length(f ->> 'help') > 200) then return format('Field "%s": help text is up to 200 characters.', k); end if;
    if t in ('single_choice', 'multi_choice') then
      if jsonb_typeof(f -> 'options') is distinct from 'array' or jsonb_array_length(f -> 'options') not between 2 and 20 then return format('Field "%s" needs 2 to 20 choices.', k); end if;
      opt_seen := '{}';
      for o in select value from jsonb_array_elements(f -> 'options') loop
        if jsonb_typeof(o) <> 'object' or exists (select 1 from jsonb_object_keys(o) x where x not in ('value', 'label'))
           or jsonb_typeof(o -> 'value') is distinct from 'string' or (o ->> 'value') !~ '^[a-z0-9_]{1,30}$'
           or jsonb_typeof(o -> 'label') is distinct from 'string' or char_length(btrim(o ->> 'label')) not between 1 and 80 then
          return format('A choice in "%s" is not valid.', k); end if;
        if (o ->> 'value') = any (opt_seen) then return format('Two choices in "%s" share a value.', k); end if;
        opt_seen := opt_seen || (o ->> 'value');
      end loop;
    elsif f ? 'options' then return format('Field "%s" cannot have choices.', k); end if;
    if (f ? 'min' or f ? 'max') then
      if t not in ('number', 'rating') then return format('Field "%s" cannot have a minimum or maximum.', k); end if;
      if (f ? 'min' and jsonb_typeof(f -> 'min') <> 'number') or (f ? 'max' and jsonb_typeof(f -> 'max') <> 'number') then return format('Field "%s": minimum and maximum must be numbers.', k); end if;
      if f ? 'min' and f ? 'max' and (f ->> 'min')::numeric > (f ->> 'max')::numeric then return format('Field "%s": the minimum is above the maximum.', k); end if;
      if t = 'rating' and ((f ? 'min' and (f ->> 'min')::numeric < 1) or (f ? 'max' and (f ->> 'max')::numeric > 10)) then return format('Field "%s": a rating runs from 1 to 10 at most.', k); end if;
      if abs(coalesce((f ->> 'min')::numeric, 0)) > 1000000000 or abs(coalesce((f ->> 'max')::numeric, 0)) > 1000000000 then return format('Field "%s": that limit is too large.', k); end if;
    end if;
    if f ? 'show_if' then
      ref := f -> 'show_if';
      if jsonb_typeof(ref) <> 'object' or exists (select 1 from jsonb_object_keys(ref) x where x not in ('field', 'equals')) or not (ref ? 'field' and ref ? 'equals') then
        return format('Field "%s": the show-only-if rule is not valid.', k); end if;
      -- it may only look at a field that comes EARLIER, so rules can never loop
      if jsonb_typeof(ref -> 'field') <> 'string' or not ((ref ->> 'field') = any (seen)) then return format('Field "%s": it can only depend on a field above it.', k); end if;
      select x into refd from jsonb_array_elements(d -> 'fields') x where x ->> 'key' = ref ->> 'field' limit 1;
      case refd ->> 'type'
        when 'yes_no' then if jsonb_typeof(ref -> 'equals') <> 'boolean' then return format('Field "%s": compare a yes/no answer with yes or no.', k); end if;
        when 'pass_fail' then if (ref -> 'equals') not in ('"pass"'::jsonb, '"fail"'::jsonb) then return format('Field "%s": compare a pass/fail answer with pass or fail.', k); end if;
        when 'single_choice', 'multi_choice' then
          if jsonb_typeof(ref -> 'equals') <> 'string' or not exists (select 1 from jsonb_array_elements(refd -> 'options') oo where oo ->> 'value' = ref ->> 'equals') then
            return format('Field "%s": compare with one of the choices above.', k); end if;
        else return format('Field "%s": it cannot depend on that kind of field.', k);
      end case;
    end if;
    seen := seen || k;
  end loop;
  return null;
end;
$$;

-- Checks a set of answers against a definition. Only fields that are SHOWN may be answered; shown required fields must be.
create function public._form_answers_error(d jsonb, a jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  f jsonb; k text; t text; v jsonb; vis jsonb := '{}'; show boolean; ref jsonb; refv jsonb; known text[] := '{}'; x text; n numeric; dt date;
begin
  if a is null or jsonb_typeof(a) <> 'object' then return 'The answers must be a set of answers.'; end if;
  for f in select value from jsonb_array_elements(d -> 'fields') loop
    k := f ->> 'key'; t := f ->> 'type'; known := known || k; v := a -> k;
    if v = 'null'::jsonb then v := null; end if;
    show := true;
    if f ? 'show_if' then
      ref := f -> 'show_if'; refv := a -> (ref ->> 'field');
      show := coalesce((vis ->> (ref ->> 'field'))::boolean, false) and refv is not null and (
        refv = (ref -> 'equals') or (jsonb_typeof(refv) = 'array' and refv @> jsonb_build_array(ref -> 'equals')));
    end if;
    vis := vis || jsonb_build_object(k, show);
    if not show then
      if v is not null then return format('"%s" should not be answered here.', f ->> 'label'); end if;
      continue;
    end if;
    if v is null then
      if coalesce((f ->> 'required')::boolean, false) then return format('"%s" is required.', f ->> 'label'); end if;
      continue;
    end if;
    case t
      when 'text' then if jsonb_typeof(v) <> 'string' or char_length(btrim(v #>> '{}')) not between 1 and 200 then return format('"%s": enter up to 200 characters.', f ->> 'label'); end if;
      when 'long_text' then if jsonb_typeof(v) <> 'string' or char_length(btrim(v #>> '{}')) not between 1 and 2000 then return format('"%s": enter up to 2000 characters.', f ->> 'label'); end if;
      when 'yes_no' then if jsonb_typeof(v) <> 'boolean' then return format('"%s": answer yes or no.', f ->> 'label'); end if;
      when 'pass_fail' then if v not in ('"pass"'::jsonb, '"fail"'::jsonb) then return format('"%s": answer pass or fail.', f ->> 'label'); end if;
      when 'number', 'rating' then
        if jsonb_typeof(v) <> 'number' then return format('"%s": enter a number.', f ->> 'label'); end if;
        n := (v #>> '{}')::numeric;
        if t = 'rating' and n <> trunc(n) then return format('"%s": choose a whole number.', f ->> 'label'); end if;
        if n < coalesce((f ->> 'min')::numeric, case when t = 'rating' then 1 else -1000000000 end)
           or n > coalesce((f ->> 'max')::numeric, case when t = 'rating' then 5 else 1000000000 end) then return format('"%s" is outside the allowed range.', f ->> 'label'); end if;
      when 'single_choice' then
        if jsonb_typeof(v) <> 'string' or not exists (select 1 from jsonb_array_elements(f -> 'options') o where o ->> 'value' = v #>> '{}') then return format('"%s": choose one of the options.', f ->> 'label'); end if;
      when 'multi_choice' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) < 1 or jsonb_array_length(v) <> (select count(distinct e) from jsonb_array_elements(v) e) then return format('"%s": choose at least one option.', f ->> 'label'); end if;
        for x in select jsonb_array_elements_text(v) loop
          if not exists (select 1 from jsonb_array_elements(f -> 'options') o where o ->> 'value' = x) then return format('"%s": choose from the options.', f ->> 'label'); end if;
        end loop;
      when 'date' then
        begin
          if jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then return format('"%s": enter a date like 2027-03-31.', f ->> 'label'); end if;
          dt := (v #>> '{}')::date;
        exception when others then return format('"%s": that is not a real date.', f ->> 'label'); end;
    end case;
  end loop;
  for x in select jsonb_object_keys(a) loop
    if not (x = any (known)) then return 'The answers include a field that is not in the form.'; end if;
  end loop;
  return null;
end;
$$;

-- ------------------------------------------------------------------ who may do what
-- Facility template: needs the manage_templates permission AND the form_templates feature for the facility (to change it). Reading needs "view".
-- Global template: platform owner (changes also need a recent authenticator code); managers may read published global templates only.
create function public._form_template_access(p_template uuid, p_write boolean) returns public.form_templates
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t public.form_templates;
begin
  select * into t from public.form_templates where id = p_template;
  if t.id is null then raise exception 'Unknown template'; end if;
  if t.org_id is null then
    if p_write then
      if not public.is_platform_admin() or not exists (select 1 from public.platform_admins pa where pa.user_id = (select auth.uid()) and pa.role = 'owner') then
        raise exception 'Not authorised' using errcode = '42501'; end if;
      if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
    elsif not public.is_platform_admin() and not exists (select 1 from public.memberships m where m.user_id = (select auth.uid())) then
      raise exception 'Not authorised' using errcode = '42501';
    end if;
  else
    perform public._require_permission(t.org_id, t.facility_id, case when p_write then 'manage_templates' else 'view' end);
    if p_write and not public._facility_has_feature(t.facility_id, 'form_templates') then
      raise exception 'Custom forms are not part of this facility''s plan.' using errcode = '42501'; end if;
  end if;
  return t;
end;
$$;

create function public._form_template_event(p_template uuid, p_version integer, p_action text) returns void
language sql security definer set search_path = public, pg_temp
as $$ insert into public.form_template_events (template_id, version, action, actor_user_id) values (p_template, p_version, p_action, (select auth.uid())); $$;

-- ------------------------------------------------------------------ reading
-- What a facility can use: published global templates plus its own (with its draft state).
create function public.form_templates_list(p_facility uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'view');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'kind', t.kind, 'category', t.category, 'description', t.description, 'global', t.org_id is null,
      'archived', t.archived_at is not null,
      'published_version', (select v.version from public.form_template_versions v where v.template_id = t.id and v.status = 'published'),
      'has_draft', exists (select 1 from public.form_template_versions v where v.template_id = t.id and v.status = 'draft')
    ) order by t.org_id is null desc, t.category, t.name)
    from public.form_templates t
    where (t.org_id is null and t.archived_at is null and exists (select 1 from public.form_template_versions v where v.template_id = t.id and v.status = 'published'))
       or t.facility_id = p_facility), '[]'::jsonb);
end;
$$;

-- Does this facility's plan (or an override) include custom forms? Lets the page say so plainly instead of failing on save.
create function public.form_templates_available(p_facility uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'view');
  return public._facility_has_feature(p_facility, 'form_templates');
end;
$$;

create function public.platform_form_templates_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'kind', t.kind, 'category', t.category, 'description', t.description, 'archived', t.archived_at is not null,
      'published_version', (select v.version from public.form_template_versions v where v.template_id = t.id and v.status = 'published'),
      'has_draft', exists (select 1 from public.form_template_versions v where v.template_id = t.id and v.status = 'draft')
    ) order by t.category, t.name) from public.form_templates t where t.org_id is null), '[]'::jsonb);
end;
$$;

-- One template with its versions. People who cannot change it (and managers reading a global template) see published versions only.
create function public.form_template_get(p_template uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare t public.form_templates; v_can_edit boolean;
begin
  t := public._form_template_access(p_template, false);
  v_can_edit := case when t.org_id is null then public.is_platform_admin()
    else exists (select 1 from public.memberships m join public.role_permissions rp on rp.role = m.role and rp.permission = 'manage_templates'
                  where m.user_id = (select auth.uid()) and m.org_id = t.org_id) end;
  return jsonb_build_object(
    'id', t.id, 'name', t.name, 'kind', t.kind, 'category', t.category, 'description', t.description, 'global', t.org_id is null,
    'facility_id', t.facility_id, 'archived', t.archived_at is not null, 'can_edit', v_can_edit,
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'status', v.status, 'definition', v.definition, 'published_at', v.published_at) order by v.version desc)
                            from public.form_template_versions v where v.template_id = t.id and (v_can_edit or v.status = 'published')), '[]'::jsonb));
end;
$$;

-- Try a form: the fields that would be shown for these answers, and what is wrong with them (if anything). Changes nothing.
create function public.form_template_preview(p_template uuid, p_version integer, p_answers jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare t public.form_templates; v public.form_template_versions;
begin
  t := public._form_template_access(p_template, false);
  select * into v from public.form_template_versions where template_id = t.id and version = p_version;
  if v.id is null or (v.status <> 'published' and not (
        case when t.org_id is null then public.is_platform_admin() else exists (select 1 from public.memberships m join public.role_permissions rp on rp.role = m.role and rp.permission = 'manage_templates'
          where m.user_id = (select auth.uid()) and m.org_id = t.org_id) end)) then
    raise exception 'Unknown template version'; end if;
  return jsonb_build_object('definition', v.definition, 'problem', public._form_answers_error(v.definition, coalesce(p_answers, '{}'::jsonb)));
end;
$$;

-- ------------------------------------------------------------------ writing
-- p_facility null makes a GLOBAL template (platform owner only); otherwise a template for that facility.
create function public.form_template_create(p_facility uuid, p_kind text, p_category text, p_name text, p_description text, p_definition jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_org uuid; v_id uuid; v_err text; v_name text := btrim(coalesce(p_name, '')); v_cat text := btrim(coalesce(p_category, '')); v_uid uuid := (select auth.uid());
begin
  if p_facility is null then
    if not exists (select 1 from public.platform_admins pa where pa.user_id = v_uid and pa.role = 'owner') or not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
    if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  else
    select org_id into v_org from public.facilities where id = p_facility;
    perform public._require_permission(v_org, p_facility, 'manage_templates');
    if not public._facility_has_feature(p_facility, 'form_templates') then raise exception 'Custom forms are not part of this facility''s plan.' using errcode = '42501'; end if;
    if (select count(*) from public.form_templates where facility_id = p_facility) >= 50 then raise exception 'A facility can have up to 50 templates. Archive one you no longer use.'; end if;
  end if;
  if p_kind is null or p_kind not in ('inspection', 'task', 'checklist', 'fault_report') then raise exception 'Choose what the template is for.'; end if;
  if char_length(v_name) not between 3 and 80 then raise exception 'Give the template a name (3 to 80 characters).'; end if;
  if char_length(v_cat) not between 2 and 40 then raise exception 'Give the template a category (2 to 40 characters).'; end if;
  if char_length(coalesce(p_description, '')) > 300 then raise exception 'The description is up to 300 characters.'; end if;
  v_err := public._form_definition_error(p_definition);
  if v_err is not null then raise exception '%', v_err; end if;
  insert into public.form_templates (org_id, facility_id, kind, category, name, description, created_by)
    values (v_org, p_facility, p_kind, v_cat, v_name, btrim(coalesce(p_description, '')), v_uid) returning id into v_id;
  insert into public.form_template_versions (template_id, version, status, definition, created_by) values (v_id, 1, 'draft', p_definition, v_uid);
  perform public._form_template_event(v_id, 1, 'created');
  if p_facility is null then
    insert into public.platform_audit_log (actor_user_id, action, detail) values (v_uid, 'form_template_created', left(v_name, 200)); end if;
  return v_id;
end;
$$;

-- Save the draft (created if there is none: the next version number). Published versions are never touched.
create function public.form_template_save_draft(p_template uuid, p_name text, p_description text, p_category text, p_definition jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t public.form_templates; v_err text; v_ver integer; v_name text := btrim(coalesce(p_name, '')); v_cat text := btrim(coalesce(p_category, '')); v_uid uuid := (select auth.uid());
begin
  t := public._form_template_access(p_template, true);
  if t.archived_at is not null then raise exception 'That template is archived. Restore it first.'; end if;
  if char_length(v_name) not between 3 and 80 then raise exception 'Give the template a name (3 to 80 characters).'; end if;
  if char_length(v_cat) not between 2 and 40 then raise exception 'Give the template a category (2 to 40 characters).'; end if;
  if char_length(coalesce(p_description, '')) > 300 then raise exception 'The description is up to 300 characters.'; end if;
  v_err := public._form_definition_error(p_definition);
  if v_err is not null then raise exception '%', v_err; end if;
  update public.form_templates set name = v_name, category = v_cat, description = btrim(coalesce(p_description, '')) where id = t.id;
  update public.form_template_versions set definition = p_definition where template_id = t.id and status = 'draft' returning version into v_ver;
  if v_ver is null then
    if (select count(*) from public.form_template_versions where template_id = t.id) >= 100 then raise exception 'This template has too many versions.'; end if;
    insert into public.form_template_versions (template_id, version, status, definition, created_by)
      values (t.id, (select coalesce(max(version), 0) + 1 from public.form_template_versions where template_id = t.id), 'draft', p_definition, v_uid) returning version into v_ver;
  end if;
  perform public._form_template_event(t.id, v_ver, 'draft_saved');
  return v_ver;
end;
$$;

-- Publish the draft: it becomes the version everything new uses, and the one before it is retired. Frozen from here on.
create function public.form_template_publish(p_template uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t public.form_templates; d public.form_template_versions; v_err text;
begin
  t := public._form_template_access(p_template, true);
  if t.archived_at is not null then raise exception 'That template is archived. Restore it first.'; end if;
  select * into d from public.form_template_versions where template_id = t.id and status = 'draft' for update;
  if d.id is null then raise exception 'There is no draft to publish.'; end if;
  v_err := public._form_definition_error(d.definition);
  if v_err is not null then raise exception '%', v_err; end if;
  update public.form_template_versions set status = 'retired' where template_id = t.id and status = 'published';
  update public.form_template_versions set status = 'published', published_at = now() where id = d.id;
  perform public._form_template_event(t.id, d.version, 'published');
  if t.org_id is null then
    insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'form_template_published', left(t.name || ' v' || d.version, 200)); end if;
  return d.version;
end;
$$;

create function public.form_template_set_archived(p_template uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t public.form_templates;
begin
  t := public._form_template_access(p_template, true);
  if p_archived is null then raise exception 'Say whether to archive or restore'; end if;
  if p_archived and t.archived_at is not null then raise exception 'That template is already archived.'; end if;
  if not p_archived and t.archived_at is null then raise exception 'That template is not archived.'; end if;
  update public.form_templates set archived_at = case when p_archived then now() end where id = t.id;
  perform public._form_template_event(t.id, null, case when p_archived then 'archived' else 'restored' end);
  if t.org_id is null then
    insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'form_template_archived', left(t.name || case when p_archived then ' archived' else ' restored' end, 200)); end if;
end;
$$;

-- Copy a template (a global one or your own) into a facility as a new DRAFT to adjust. The copy starts from the latest published version, else the draft.
create function public.form_template_copy(p_template uuid, p_facility uuid, p_name text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t public.form_templates; v public.form_template_versions; v_id uuid; v_org uuid; v_uid uuid := (select auth.uid()); v_name text := btrim(coalesce(p_name, ''));
begin
  t := public._form_template_access(p_template, false);
  if t.org_id is null and t.archived_at is not null then raise exception 'Unknown template'; end if;
  select org_id into v_org from public.facilities where id = p_facility;
  perform public._require_permission(v_org, p_facility, 'manage_templates');
  if not public._facility_has_feature(p_facility, 'form_templates') then raise exception 'Custom forms are not part of this facility''s plan.' using errcode = '42501'; end if;
  if t.org_id is not null and t.org_id <> v_org then raise exception 'Unknown template'; end if;
  if char_length(v_name) not between 3 and 80 then raise exception 'Give the template a name (3 to 80 characters).'; end if;
  if (select count(*) from public.form_templates where facility_id = p_facility) >= 50 then raise exception 'A facility can have up to 50 templates. Archive one you no longer use.'; end if;
  select * into v from public.form_template_versions where template_id = t.id and status in ('published', 'draft') order by (status = 'published') desc limit 1;
  if v.id is null then raise exception 'Unknown template'; end if;
  insert into public.form_templates (org_id, facility_id, kind, category, name, description, created_by) values (v_org, p_facility, t.kind, t.category, v_name, t.description, v_uid) returning id into v_id;
  insert into public.form_template_versions (template_id, version, status, definition, created_by) values (v_id, 1, 'draft', v.definition, v_uid);
  perform public._form_template_event(v_id, 1, 'copied');
  return v_id;
end;
$$;

revoke all on function
  public._form_version_frozen(), public._form_definition_error(jsonb), public._form_answers_error(jsonb, jsonb), public._form_template_access(uuid, boolean),
  public._form_template_event(uuid, integer, text), public.form_templates_list(uuid), public.form_templates_available(uuid), public.platform_form_templates_list(), public.form_template_get(uuid),
  public.form_template_preview(uuid, integer, jsonb), public.form_template_create(uuid, text, text, text, text, jsonb),
  public.form_template_save_draft(uuid, text, text, text, jsonb), public.form_template_publish(uuid), public.form_template_set_archived(uuid, boolean),
  public.form_template_copy(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.form_templates_list(uuid), public.form_templates_available(uuid), public.platform_form_templates_list(), public.form_template_get(uuid), public.form_template_preview(uuid, integer, jsonb),
  public.form_template_create(uuid, text, text, text, text, jsonb), public.form_template_save_draft(uuid, text, text, text, jsonb), public.form_template_publish(uuid),
  public.form_template_set_archived(uuid, boolean), public.form_template_copy(uuid, uuid, text)
  to authenticated;

-- ------------------------------------------------------------------ the starter set (generic, not clinical; the owner can edit, archive or add to it)
do $$
declare
  s record; v_id uuid; v_err text;
begin
  for s in select * from (values
    ('Equipment daily check', 'inspection', 'Safety', 'A quick look at a piece of shared equipment before use.',
     '{"fields":[
        {"key":"looks_ok","label":"Does it look undamaged?","type":"pass_fail","required":true},
        {"key":"damage_details","label":"What is damaged?","type":"long_text","required":true,"show_if":{"field":"looks_ok","equals":"fail"}},
        {"key":"works","label":"Does it work normally?","type":"yes_no","required":true},
        {"key":"battery","label":"Battery level","type":"single_choice","options":[{"value":"full","label":"Full"},{"value":"half","label":"About half"},{"value":"low","label":"Low"}]},
        {"key":"notes","label":"Anything else?","type":"long_text"}]}'),
    ('Radio check', 'inspection', 'Safety', 'Check a two-way radio is ready for the shift.',
     '{"fields":[
        {"key":"signal","label":"Is the signal clear?","type":"pass_fail","required":true},
        {"key":"battery_ok","label":"Is the battery fine for a full shift?","type":"pass_fail","required":true},
        {"key":"clip","label":"Is the clip or strap secure?","type":"yes_no","required":true},
        {"key":"notes","label":"Notes","type":"long_text"}]}'),
    ('Phone or tablet check', 'inspection', 'Safety', 'Check a shared phone or tablet is ready to use.',
     '{"fields":[
        {"key":"screen","label":"Is the screen undamaged?","type":"pass_fail","required":true},
        {"key":"charges","label":"Does it charge?","type":"pass_fail","required":true},
        {"key":"case_ok","label":"Is the case in place?","type":"yes_no"},
        {"key":"rating","label":"Overall condition","type":"rating","min":1,"max":5},
        {"key":"notes","label":"Notes","type":"long_text"}]}'),
    ('Key count', 'checklist', 'Security', 'Count the keys that should be on the board.',
     '{"fields":[
        {"key":"counted","label":"How many keys are on the board?","type":"number","required":true,"min":0,"max":500},
        {"key":"all_present","label":"Are all keys present?","type":"yes_no","required":true},
        {"key":"missing","label":"Which keys are missing?","type":"long_text","required":true,"show_if":{"field":"all_present","equals":false}}]}'),
    ('End of shift equipment check', 'task', 'Shift', 'Make sure shared equipment is back and tidy at the end of a shift.',
     '{"fields":[
        {"key":"all_returned","label":"Is all shared equipment returned?","type":"yes_no","required":true},
        {"key":"still_out","label":"Which items are still out?","type":"long_text","required":true,"show_if":{"field":"all_returned","equals":false}},
        {"key":"charging","label":"Is everything on charge that should be?","type":"yes_no"},
        {"key":"done_on","label":"Date checked","type":"date"}]}'),
    ('Report a fault', 'fault_report', 'Faults', 'The details to collect when something is not working.',
     '{"fields":[
        {"key":"problem","label":"What is wrong?","type":"single_choice","required":true,"options":[{"value":"wont_start","label":"Will not turn on"},{"value":"damaged","label":"Damaged"},{"value":"battery","label":"Battery problem"},{"value":"other","label":"Something else"}]},
        {"key":"other_detail","label":"Tell us more","type":"long_text","required":true,"show_if":{"field":"problem","equals":"other"}},
        {"key":"safe","label":"Is it safe to leave where it is?","type":"yes_no"}]}')
  ) as x(name, kind, category, description, def)
  loop
    v_err := public._form_definition_error(s.def::jsonb);
    if v_err is not null then raise exception 'Starter template "%" is invalid: %', s.name, v_err; end if;
    insert into public.form_templates (kind, category, name, description) values (s.kind, s.category, s.name, s.description) returning id into v_id;
    insert into public.form_template_versions (template_id, version, status, definition, published_at) values (v_id, 1, 'published', s.def::jsonb, now());
    insert into public.form_template_events (template_id, version, action) values (v_id, 1, 'published');
  end loop;
end $$;
