-- Final programme 1.2 (D-077): the owner can also change the wording of the task reminder, missed task, task escalation, quarantine and warranty e-mails.
-- Same safety rules as before (no links or e-mail addresses typed in, the real link and footer always added by AssetTap); one more approved placeholder, {task}.
alter table public.notification_template_overrides drop constraint notification_template_overrides_kind_check;
alter table public.notification_template_overrides add constraint notification_template_overrides_kind_check
  check (kind in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto',
                  'task_reminder', 'task_missed', 'task_escalation', 'asset_quarantined', 'warranty_expiry'));

create or replace function public._notification_text_error(p_subject text, p_intro text) returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare m text;
begin
  if p_subject is null or char_length(btrim(p_subject)) not between 3 and 120 then return 'The subject must be 3 to 120 characters.'; end if;
  if p_intro is null or char_length(btrim(p_intro)) not between 10 and 600 then return 'The opening text must be 10 to 600 characters.'; end if;
  if p_subject ~ '[\r\n\t]' then return 'The subject must be on one line.'; end if;
  if p_subject ~* '(https?:|www\.|://|@)' or p_intro ~* '(https?:|www\.|://|@)' then return 'Web links and e-mail addresses cannot be typed into a template. AssetTap adds the real link itself.'; end if;
  for m in select (regexp_matches(p_subject || ' ' || p_intro, '\{([^{}]*)\}', 'g'))[1] loop
    if m not in ('asset', 'facility', 'when', 'duration', 'task') then return format('{%s} is not a placeholder you can use. Use {asset}, {facility}, {when}, {duration} or {task}.', m); end if;
  end loop;
  if regexp_replace(p_subject || ' ' || p_intro, '\{(asset|facility|when|duration|task)\}', '', 'g') ~ '[{}]' then return 'Curly brackets can only be used for the approved placeholders.'; end if;
  if p_intro ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' or p_subject ~ '[\x01-\x1f]' then return 'The text contains characters that are not allowed.'; end if;
  return null;
end;
$$;

create or replace function public.platform_notification_template_save(p_kind text, p_subject text, p_intro text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_op uuid := (select auth.uid()); v_reason text := btrim(coalesce(p_reason, '')); v_err text;
begin
  if not exists (select 1 from public.platform_admins pa where pa.user_id = v_op and pa.role = 'owner') or not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_kind is null or p_kind not in ('overdue_manager', 'overdue_owner', 'fault', 'maintenance_due', 'missing_auto',
                                      'task_reminder', 'task_missed', 'task_escalation', 'asset_quarantined', 'warranty_expiry') then raise exception 'That e-mail cannot be changed.'; end if;
  v_err := public._notification_text_error(p_subject, p_intro);
  if v_err is not null then raise exception '%', v_err; end if;
  insert into public.notification_template_overrides (kind, subject, intro, updated_by) values (p_kind, btrim(p_subject), btrim(p_intro), v_op)
    on conflict (kind) do update set subject = excluded.subject, intro = excluded.intro, updated_by = excluded.updated_by, updated_at = now();
  insert into public.notification_template_events (kind, action, subject, intro, reason, actor_user_id) values (p_kind, 'saved', btrim(p_subject), btrim(p_intro), v_reason, v_op);
  insert into public.platform_audit_log (actor_user_id, action, detail) values (v_op, 'notification_template_saved', left(p_kind || ': ' || v_reason, 200));
end;
$$;
