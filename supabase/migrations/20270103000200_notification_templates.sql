-- Stage 3, part 2a: editable wording for the alert e-mails (D-062).
-- The platform owner can change the subject and opening text of five alert kinds (overdue, overdue escalated, fault, inspection due, marked missing).
-- Safety rules live here and in the sender: only four fixed placeholders are allowed; no web links can be typed in (the sender always adds the one
-- real link and the footer itself, so a template can never remove them or send people elsewhere); the facts in the message come from the system.
-- With no override saved, every e-mail reads exactly as before. Additive.

create table public.notification_template_overrides (
  kind text primary key check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto')),
  subject text not null check (char_length(subject) between 3 and 120),
  intro text not null check (char_length(intro) between 10 and 600),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.notification_template_overrides enable row level security;
revoke all on public.notification_template_overrides from public, anon, authenticated, service_role;

create table public.notification_template_events (
  id bigint generated always as identity primary key,
  kind text not null,
  action text not null check (action in ('saved', 'reset')),
  subject text,
  intro text,
  reason text not null check (char_length(reason) between 5 and 300),
  actor_user_id uuid not null,
  created_at timestamptz not null default now()
);
create index notification_template_events_kind_idx on public.notification_template_events (kind, created_at desc);
alter table public.notification_template_events enable row level security;
revoke all on public.notification_template_events from public, anon, authenticated, service_role;
revoke all on sequence public.notification_template_events_id_seq from public, anon, authenticated, service_role;
create trigger notification_template_events_no_change before update or delete on public.notification_template_events for each row execute function public._append_only_ledger();
create trigger notification_template_events_no_truncate before truncate on public.notification_template_events for each statement execute function public._append_only_ledger();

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
                    'notification_template_saved', 'notification_template_reset'));

-- Null when fine, otherwise a sentence for a person. Only {asset}, {facility}, {when} and {duration} may appear in braces; no links; no line breaks in the subject.
create function public._notification_text_error(p_subject text, p_intro text) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare m text;
begin
  if p_subject is null or char_length(btrim(p_subject)) not between 3 and 120 then return 'The subject must be 3 to 120 characters.'; end if;
  if p_intro is null or char_length(btrim(p_intro)) not between 10 and 600 then return 'The opening text must be 10 to 600 characters.'; end if;
  if p_subject ~ '[\r\n\t]' then return 'The subject must be on one line.'; end if;
  if p_subject ~* '(https?:|www\.|://|@)' or p_intro ~* '(https?:|www\.|://|@)' then return 'Web links and e-mail addresses cannot be typed into a template. AssetTap adds the real link itself.'; end if;
  for m in select (regexp_matches(p_subject || ' ' || p_intro, '\{([^{}]*)\}', 'g'))[1] loop
    if m not in ('asset', 'facility', 'when', 'duration') then return format('{%s} is not a placeholder you can use. Use {asset}, {facility}, {when} or {duration}.', m); end if;
  end loop;
  if regexp_replace(p_subject || ' ' || p_intro, '\{(asset|facility|when|duration)\}', '', 'g') ~ '[{}]' then return 'Curly brackets can only be used for the four placeholders.'; end if;
  if p_intro ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' or p_subject ~ '[\x01-\x1f]' then return 'The text contains characters that are not allowed.'; end if;
  return null;
end;
$$;

create function public.platform_notification_templates() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(kind, jsonb_build_object('subject', subject, 'intro', intro, 'updated_at', updated_at)) from public.notification_template_overrides), '{}'::jsonb);
end;
$$;

create function public.platform_notification_template_save(p_kind text, p_subject text, p_intro text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); v_err text;
begin
  if not exists (select 1 from public.platform_admins pa where pa.user_id = v_op and pa.role = 'owner') or not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_kind is null or p_kind not in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto') then raise exception 'That e-mail cannot be changed.'; end if;
  v_err := public._notification_text_error(p_subject, p_intro);
  if v_err is not null then raise exception '%', v_err; end if;
  insert into public.notification_template_overrides (kind, subject, intro, updated_by) values (p_kind, btrim(p_subject), btrim(p_intro), v_op)
    on conflict (kind) do update set subject = excluded.subject, intro = excluded.intro, updated_by = excluded.updated_by, updated_at = now();
  insert into public.notification_template_events (kind, action, subject, intro, reason, actor_user_id) values (p_kind, 'saved', btrim(p_subject), btrim(p_intro), v_reason, v_op);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'notification_template_saved', left(p_kind || ': ' || v_reason, 200));
end;
$$;

-- Back to the built-in wording.
create function public.platform_notification_template_reset(p_kind text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not exists (select 1 from public.platform_admins pa where pa.user_id = v_op and pa.role = 'owner') or not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  delete from public.notification_template_overrides where kind = p_kind;
  if not found then raise exception 'That e-mail already uses the built-in wording.'; end if;
  insert into public.notification_template_events (kind, action, reason, actor_user_id) values (p_kind, 'reset', v_reason, v_op);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'notification_template_reset', left(p_kind || ': ' || v_reason, 200));
end;
$$;

-- For the e-mail worker (server only): the wording to use, by kind.
create function public.notification_template_overrides() returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(jsonb_object_agg(kind, jsonb_build_object('subject', subject, 'intro', intro)), '{}'::jsonb) from public.notification_template_overrides; $$;

revoke all on function
  public._notification_text_error(text, text), public.platform_notification_templates(), public.platform_notification_template_save(text, text, text, text),
  public.platform_notification_template_reset(text, text), public.notification_template_overrides()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_notification_templates(), public.platform_notification_template_save(text, text, text, text), public.platform_notification_template_reset(text, text) to authenticated;
grant execute on function public.notification_template_overrides() to service_role;
