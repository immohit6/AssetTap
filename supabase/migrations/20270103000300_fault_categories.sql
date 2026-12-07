-- Stage 3, part 2b: fault categories (D-063).
-- Today a fault report is a free-text note. This adds a short list of kinds of problem that staff can tap (optional), managed by the platform owner.
-- The core staff action function is NOT touched: the server turns the chosen category into the start of the note ("Battery problem: details"), so
-- reporting a fault stays one transaction, idempotent and race-safe exactly as before, and staff can still report with no category at all.
-- Additive. Categories are never deleted, only switched off, so old notes always make sense.

create table public.fault_categories (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check (char_length(label) between 2 and 40),
  active boolean not null default true,
  sort_order integer not null default 100 check (sort_order between 1 and 999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.fault_categories enable row level security;
revoke all on public.fault_categories from public, anon, authenticated, service_role;

create table public.fault_category_events (
  id bigint generated always as identity primary key,
  category_key text not null,
  action text not null check (action in ('created', 'changed')),
  detail text not null check (char_length(detail) <= 200),
  reason text not null check (char_length(reason) between 5 and 300),
  actor_user_id uuid not null,
  created_at timestamptz not null default now()
);
create index fault_category_events_key_idx on public.fault_category_events (category_key, created_at desc);
alter table public.fault_category_events enable row level security;
revoke all on public.fault_category_events from public, anon, authenticated, service_role;
revoke all on sequence public.fault_category_events_id_seq from public, anon, authenticated, service_role;
create trigger fault_category_events_no_change before update or delete on public.fault_category_events for each row execute function public._append_only_ledger();
create trigger fault_category_events_no_truncate before truncate on public.fault_category_events for each statement execute function public._append_only_ledger();

alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check
  check (action in ('overview_viewed', 'org_exported', 'org_deleted', 'client_created', 'facility_plan_set', 'grant_added', 'grant_ended',
                    'org_billing_set', 'org_suspension_set', 'customers_viewed', 'mfa_requests_viewed', 'mfa_reset', 'mfa_request_rejected',
                    'platform_admin_added', 'platform_admin_removed', 'platform_signin_refused',
                    'plan_version_saved', 'plan_version_discarded', 'plan_version_published', 'plan_version_scheduled', 'stripe_price_recorded', 'setup_fee_waived',
                    'promotion_created', 'promotion_disabled', 'plan_version_migration', 'revenue_viewed',
                    'feature_state_changed', 'feature_edited', 'feature_dependencies_set',
                    'plan_created', 'plan_edited', 'plan_features_set', 'plan_archived', 'plans_reordered',
                    'form_template_created', 'form_template_published', 'form_template_archived',
                    'notification_template_saved', 'notification_template_reset',
                    'fault_category_created', 'fault_category_changed'));

insert into public.fault_categories (key, label, sort_order) values
  ('wont_turn_on', 'Will not turn on', 10), ('damaged', 'Damaged', 20), ('battery', 'Battery problem', 30),
  ('screen', 'Screen or display', 40), ('missing_part', 'Missing part', 50), ('other', 'Something else', 90);

-- The list staff see: active categories in order (server only; the label page has no sign-in yet when it asks).
create function public.fault_categories_active() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(jsonb_build_object('key', key, 'label', label) order by sort_order, label), '[]'::jsonb) from public.fault_categories where active; $$;

create function public.platform_fault_categories() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', key, 'label', label, 'active', active, 'sort_order', sort_order) order by sort_order, label) from public.fault_categories), '[]'::jsonb);
end;
$$;

-- Create (p_key null) or change a category. A key is made from the label once and never changes. At most 12 can be active at a time.
create function public.platform_fault_category_save(p_key text, p_label text, p_active boolean, p_sort integer, p_reason text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); v_label text := btrim(coalesce(p_label, ''));
  v_key text; v_base text; v_n integer := 1; c public.fault_categories;
begin
  if not exists (select 1 from public.platform_admins pa where pa.user_id = v_op and pa.role = 'owner') or not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if char_length(v_label) not between 2 and 40 then raise exception 'Give the category a name (2 to 40 characters).'; end if;
  if v_label ~ '[^[:print:]]' or v_label ~* '(https?:|www\.|://|@)' then raise exception 'A category name cannot contain links, addresses or odd characters.'; end if;
  if p_sort is null or p_sort not between 1 and 999 then raise exception 'The position must be a number from 1 to 999.'; end if;
  if p_key is null then
    v_base := trim(both '_' from regexp_replace(lower(v_label), '[^a-z0-9]+', '_', 'g'));
    if v_base = '' then raise exception 'The category name needs some letters or numbers.'; end if;
    v_base := left(case when v_base ~ '^[a-z]' then v_base else 'c_' || v_base end, 36);
    v_key := v_base;
    while exists (select 1 from public.fault_categories where key = v_key) loop
      v_n := v_n + 1;
      if v_n > 99 then raise exception 'Too many categories with a similar name. Choose a different name.'; end if;
      v_key := v_base || '_' || v_n;
    end loop;
    if coalesce(p_active, true) and (select count(*) from public.fault_categories where active) >= 12 then raise exception 'At most 12 categories can be active. Switch one off first.'; end if;
    insert into public.fault_categories (key, label, active, sort_order) values (v_key, v_label, coalesce(p_active, true), p_sort);
    insert into public.fault_category_events (category_key, action, detail, reason, actor_user_id) values (v_key, 'created', left(v_label, 200), v_reason, v_op);
    insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'fault_category_created', left(v_key || ': ' || v_reason, 200));
    return v_key;
  end if;
  select * into c from public.fault_categories where key = p_key for update;
  if c.id is null then raise exception 'Unknown category'; end if;
  if p_active is null then raise exception 'Say whether the category is on or off.'; end if;
  if p_active and not c.active and (select count(*) from public.fault_categories where active) >= 12 then raise exception 'At most 12 categories can be active. Switch one off first.'; end if;
  update public.fault_categories set label = v_label, active = p_active, sort_order = p_sort, updated_at = now() where id = c.id;
  insert into public.fault_category_events (category_key, action, detail, reason, actor_user_id)
    values (c.key, 'changed', left(format('%s, %s, position %s', v_label, case when p_active then 'on' else 'off' end, p_sort), 200), v_reason, v_op);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'fault_category_changed', left(c.key || ': ' || v_reason, 200));
  return c.key;
end;
$$;

revoke all on function public.fault_categories_active(), public.platform_fault_categories(), public.platform_fault_category_save(text, text, boolean, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_fault_categories(), public.platform_fault_category_save(text, text, boolean, integer, text) to authenticated;
grant execute on function public.fault_categories_active() to service_role;
