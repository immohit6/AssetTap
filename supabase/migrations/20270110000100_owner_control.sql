-- Final programme Stage 2: platform owner control (additive).
--  * owner audit history keeps the PREVIOUS and NEW value of important changes and can be searched;
--  * organisation-level feature overrides (allow or deny, optional end date) and a fixed, documented order of evaluation;
--  * the feature kill switch now also beats the pilot plan (before, a disabled feature stayed on for pilot organisations);
--  * support notes per organisation (append-only, no personal information);
--  * owner dashboard and pilot overview (read-only, counts only).
-- Order of evaluation of _facility_has_feature (first rule that applies wins):
--   1 unknown facility -> no;  2 core feature -> yes (returns and history can never be taken away);
--   3 feature not switched on (development, testing, disabled) -> no, for everyone including pilots;
--   4 organisation DENY override in force -> no;  5 pilot plan -> yes;  6 billing block (suspended, unpaid) -> no;
--   7 plan includes it, OR facility grant in force, OR organisation ALLOW override in force -> yes;  otherwise no.

-- ------------------------------------------------------------------ audit history with previous and new values
alter table public.platform_audit_log
  add column previous_value text check (previous_value is null or char_length(previous_value) <= 200),
  add column new_value text check (new_value is null or char_length(new_value) <= 200),
  add column org_id uuid;
create index platform_audit_log_org_idx on public.platform_audit_log (org_id, created_at desc);
create index platform_audit_log_created_idx on public.platform_audit_log (created_at desc);

-- The list of allowed action names has been edited in every stage; the table is only ever written by owner-checked functions, so a name pattern is enough.
alter table public.platform_audit_log drop constraint platform_audit_log_action_check;
alter table public.platform_audit_log add constraint platform_audit_log_action_check check (action ~ '^[a-z][a-z0-9_]{2,48}$');

create function public._platform_log(p_action text, p_detail text, p_previous text, p_new text, p_org uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.platform_audit_log (actor_user_id, action, detail, previous_value, new_value, org_id)
  values ((select auth.uid()), p_action, left(p_detail, 200), left(p_previous, 200), left(p_new, 200), p_org);
$$;

-- Record previous and new values around the four most important existing changes (the original function keeps doing its own checks and its own log line).
alter function public.platform_set_suspension(uuid, boolean, text) rename to _platform_set_suspension_impl;
alter function public.platform_feature_set_state(text, text, text) rename to _platform_feature_set_state_impl;
alter function public.platform_set_facility_plan(uuid, text, text) rename to _platform_set_facility_plan_impl;
alter function public.platform_set_org_billing(uuid, text, text, integer, text) rename to _platform_set_org_billing_impl;

create function public.platform_set_suspension(p_org uuid, p_suspended boolean, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_prev boolean;
begin
  select suspended_at is not null into v_prev from public.org_billing where org_id = p_org;
  perform public._platform_set_suspension_impl(p_org, p_suspended, p_reason);
  perform public._platform_log('value_changed', 'suspension: ' || coalesce(p_reason, ''), case when v_prev then 'suspended' else 'not suspended' end,
                               case when p_suspended then 'suspended' else 'not suspended' end, p_org);
end;
$$;

create function public.platform_feature_set_state(p_feature text, p_state text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_prev text;
begin
  select state into v_prev from public.features where key = p_feature;
  perform public._platform_feature_set_state_impl(p_feature, p_state, p_reason);
  perform public._platform_log('value_changed', 'feature ' || p_feature || ': ' || coalesce(p_reason, ''), v_prev, p_state, null);
end;
$$;

create function public.platform_set_facility_plan(p_facility uuid, p_plan text, p_interval text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_prev text; v_org uuid;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  select key into v_prev from public._facility_plan(p_facility);
  perform public._platform_set_facility_plan_impl(p_facility, p_plan, p_interval);
  perform public._platform_log('value_changed', 'facility plan ' || p_facility::text, v_prev, p_plan, v_org);
end;
$$;

create function public.platform_set_org_billing(p_org uuid, p_mode text, p_plan text, p_days integer, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_prev text; v_new text;
begin
  select plan_key || '/' || status into v_prev from public.org_billing where org_id = p_org;
  perform public._platform_set_org_billing_impl(p_org, p_mode, p_plan, p_days, p_reason);
  select plan_key || '/' || status into v_new from public.org_billing where org_id = p_org;
  perform public._platform_log('value_changed', 'billing ' || coalesce(p_mode, '') || ': ' || coalesce(p_reason, ''), v_prev, v_new, p_org);
end;
$$;

revoke all on function public._platform_set_suspension_impl(uuid, boolean, text), public._platform_feature_set_state_impl(text, text, text),
  public._platform_set_facility_plan_impl(uuid, text, text), public._platform_set_org_billing_impl(uuid, text, text, integer, text),
  public._platform_log(text, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.platform_set_suspension(uuid, boolean, text), public.platform_feature_set_state(text, text, text),
  public.platform_set_facility_plan(uuid, text, text), public.platform_set_org_billing(uuid, text, text, integer, text) from public, anon;
grant execute on function public.platform_set_suspension(uuid, boolean, text), public.platform_feature_set_state(text, text, text),
  public.platform_set_facility_plan(uuid, text, text), public.platform_set_org_billing(uuid, text, text, integer, text) to authenticated;

create function public.platform_audit_search(p_text text, p_action text, p_from date, p_to date, p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_q text := nullif(btrim(coalesce(p_text, '')), ''); v_n integer := least(greatest(coalesce(p_limit, 100), 1), 500); v jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb) into v from (
    select a.id, a.created_at, a.action, a.detail, a.previous_value, a.new_value, o.name as org_name,
           (select u.email from auth.users u where u.id = a.actor_user_id) as actor
      from public.platform_audit_log a left join public.organizations o on o.id = a.org_id
     where (p_action is null or p_action = '' or a.action = p_action)
       and (p_from is null or a.created_at >= p_from::timestamptz)
       and (p_to is null or a.created_at < (p_to + 1)::timestamptz)
       and (v_q is null or a.action ilike '%' || v_q || '%' or coalesce(a.detail, '') ilike '%' || v_q || '%'
            or coalesce(a.previous_value, '') ilike '%' || v_q || '%' or coalesce(a.new_value, '') ilike '%' || v_q || '%' or coalesce(o.name, '') ilike '%' || v_q || '%')
     order by a.id desc limit v_n) x;
  return v;
end;
$$;

create function public.platform_audit_actions() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(a order by a) from (select distinct action as a from public.platform_audit_log) q), '[]'::jsonb);
end;
$$;

-- ------------------------------------------------------------------ organisation-level feature overrides
create table public.org_feature_overrides (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  feature_key text not null references public.features (key),
  mode text not null check (mode in ('allow', 'deny')),
  reason text not null check (char_length(reason) between 5 and 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz check (expires_at is null or expires_at > created_at),
  revoked_at timestamptz,
  revoked_by uuid
);
create index org_feature_overrides_lookup on public.org_feature_overrides (org_id, feature_key) where revoked_at is null;
create index org_feature_overrides_feature_idx on public.org_feature_overrides (feature_key);
alter table public.org_feature_overrides enable row level security;
revoke all on public.org_feature_overrides from public, anon, authenticated, service_role;
-- History is kept: a row can only ever be ended (revoked), never edited or deleted.
create function public._org_override_guard() returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op <> 'UPDATE' or old.revoked_at is not null
     or (to_jsonb(new) - 'revoked_at' - 'revoked_by') is distinct from (to_jsonb(old) - 'revoked_at' - 'revoked_by') then
    raise exception 'Overrides can only be ended, never edited or deleted';
  end if;
  return new;
end;
$$;
create trigger org_override_guard before update or delete on public.org_feature_overrides for each row execute function public._org_override_guard();
create trigger org_override_no_truncate before truncate on public.org_feature_overrides for each statement execute function public._org_override_guard();

create function public._org_override_active(p_org uuid, p_feature text, p_mode text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.org_feature_overrides o where o.org_id = p_org and o.feature_key = p_feature and o.mode = p_mode
                  and o.revoked_at is null and (o.expires_at is null or o.expires_at > now()));
$$;

create or replace function public._facility_has_feature(p_facility uuid, p_feature text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_org uuid; p public.plans;
begin
  select org_id into v_org from public.facilities where id = p_facility;
  if v_org is null then return false; end if;
  if exists (select 1 from public.features where key = p_feature and core) then return true; end if;
  if not exists (select 1 from public.features where key = p_feature and release_status = 'enabled') then return false; end if;
  if public._org_override_active(v_org, p_feature, 'deny') then return false; end if;
  p := public._facility_plan(p_facility);
  if p.key = 'pilot' then return true; end if;
  if public._billing_block_reason(v_org) is not null then return false; end if;
  return exists (select 1 from public.plan_features where plan_key = p.key and feature_key = p_feature)
      or exists (select 1 from public.entitlement_grants g where g.facility_id = p_facility and g.kind = 'feature'
                 and g.feature_key = p_feature and g.revoked_at is null and g.expires_at > now())
      or public._org_override_active(v_org, p_feature, 'allow');
end;
$$;

create function public.platform_org_override_set(p_org uuid, p_feature text, p_mode text, p_days integer, p_reason text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_id uuid; v_prev text; f public.features;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if p_mode not in ('allow', 'deny') then raise exception 'Choose allow or deny'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  if p_days is not null and p_days not between 1 and 730 then raise exception 'Choose 1 to 730 days, or leave it open-ended'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown organisation'; end if;
  select * into f from public.features where key = p_feature;
  if f.key is null then raise exception 'Unknown feature'; end if;
  if f.core then raise exception 'Returns and history are part of every plan and cannot be switched off or overridden'; end if;
  if p_mode = 'allow' and f.release_status <> 'enabled' then raise exception '% is not switched on yet, so it cannot be given to anyone', f.name; end if;
  select case when public._org_override_active(p_org, p_feature, 'allow') then 'allow' when public._org_override_active(p_org, p_feature, 'deny') then 'deny' else 'none' end into v_prev;
  update public.org_feature_overrides set revoked_at = now(), revoked_by = (select auth.uid())
   where org_id = p_org and feature_key = p_feature and revoked_at is null;
  insert into public.org_feature_overrides (org_id, feature_key, mode, reason, created_by, expires_at)
    values (p_org, p_feature, p_mode, v_reason, (select auth.uid()), case when p_days is null then null else now() + make_interval(days => p_days) end)
    returning id into v_id;
  perform public._platform_log('org_override_set', p_feature || ': ' || v_reason, v_prev, p_mode, p_org);
  return v_id;
end;
$$;

create function public.platform_org_override_end(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare o public.org_feature_overrides; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'Give a reason (5 to 300 characters)'; end if;
  select * into o from public.org_feature_overrides where id = p_id and revoked_at is null;
  if o.id is null then raise exception 'That override has already ended'; end if;
  update public.org_feature_overrides set revoked_at = now(), revoked_by = (select auth.uid()) where id = p_id;
  perform public._platform_log('org_override_ended', o.feature_key || ': ' || v_reason, o.mode, 'none', o.org_id);
end;
$$;

-- ------------------------------------------------------------------ support notes (append-only; no resident or staff personal information)
create table public.org_support_notes (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations (id),
  author_user_id uuid not null,
  note text not null check (char_length(note) between 3 and 1000),
  created_at timestamptz not null default now()
);
create index org_support_notes_org_idx on public.org_support_notes (org_id, id desc);
alter table public.org_support_notes enable row level security;
revoke all on public.org_support_notes from public, anon, authenticated, service_role;
revoke all on sequence public.org_support_notes_id_seq from public, anon, authenticated, service_role;
create trigger org_support_notes_no_change before update or delete on public.org_support_notes for each row execute function public._append_only_ledger();
create trigger org_support_notes_no_truncate before truncate on public.org_support_notes for each statement execute function public._append_only_ledger();

create function public.platform_support_note_add(p_org uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_note text := btrim(coalesce(p_note, ''));
begin
  if not public._platform_can('view_customers') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if char_length(v_note) not between 3 and 1000 then raise exception 'A note must be 3 to 1000 characters'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Unknown organisation'; end if;
  insert into public.org_support_notes (org_id, author_user_id, note) values (p_org, (select auth.uid()), v_note);
  perform public._platform_log('support_note_added', null, null, null, p_org);
end;
$$;

-- One organisation, everything the owner needs on one screen.
create function public.platform_org_detail(p_org uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not public._platform_can('view_customers') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations where id = p_org) then return null; end if;
  select jsonb_build_object(
    'org_id', o.id, 'name', o.name, 'created_at', o.created_at,
    'billing', (select jsonb_build_object('plan_key', b.plan_key, 'status', b.status, 'suspended', b.suspended_at is not null, 'interval', b.interval, 'period_end', b.current_period_end) from public.org_billing b where b.org_id = o.id),
    'facilities', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'plan', (select pl.name from public._facility_plan(f.id) pl)) order by f.name) from public.facilities f where f.org_id = o.id and f.archived_at is null), '[]'::jsonb),
    'assets', (select count(*) from public.assets a where a.org_id = o.id and a.status <> 'retired'),
    'staff', (select count(*) from public.staff s where s.org_id = o.id and s.active),
    'last_activity', (select max(e.created_at) from public.asset_events e where e.org_id = o.id),
    'overrides', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'feature_key', x.feature_key, 'feature_name', ft.name, 'mode', x.mode, 'reason', x.reason, 'created_at', x.created_at, 'expires_at', x.expires_at) order by x.created_at desc)
                             from public.org_feature_overrides x join public.features ft on ft.key = x.feature_key
                            where x.org_id = o.id and x.revoked_at is null and (x.expires_at is null or x.expires_at > now())), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.created_at, 'note', n.note, 'author', (select u.email from auth.users u where u.id = n.author_user_id)) order by n.id desc)
                         from (select * from public.org_support_notes where org_id = o.id order by id desc limit 50) n), '[]'::jsonb)
  ) into v from public.organizations o where o.id = p_org;
  perform public._platform_log('org_viewed', null, null, null, p_org);
  return v;
end;
$$;

-- ------------------------------------------------------------------ owner dashboard and pilot overview (counts only)
create function public.platform_dashboard() returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select jsonb_build_object(
    'organisations', (select count(*) from public.organizations),
    'facilities', (select count(*) from public.facilities where archived_at is null),
    'assets', (select count(*) from public.assets where status <> 'retired'),
    'by_plan', coalesce((select jsonb_object_agg(k, n) from (select coalesce(b.plan_key, 'pilot') as k, count(*) as n from public.organizations o left join public.org_billing b on b.org_id = o.id group by 1) q), '{}'::jsonb),
    'by_status', coalesce((select jsonb_object_agg(k, n) from (select coalesce(b.status, 'none') as k, count(*) as n from public.organizations o left join public.org_billing b on b.org_id = o.id group by 1) q), '{}'::jsonb),
    'suspended', (select count(*) from public.org_billing where suspended_at is not null),
    'past_due', (select count(*) from public.org_billing where status = 'past_due'),
    'quiet_14_days', (select count(*) from public.organizations o where o.created_at < now() - interval '14 days'
                        and not exists (select 1 from public.asset_events e where e.org_id = o.id and e.created_at >= now() - interval '14 days')),
    'grants_active', (select count(*) from public.entitlement_grants where revoked_at is null and expires_at > now()),
    'grants_ending_14_days', (select count(*) from public.entitlement_grants where revoked_at is null and expires_at > now() and expires_at <= now() + interval '14 days'),
    'overrides_active', (select count(*) from public.org_feature_overrides where revoked_at is null and (expires_at is null or expires_at > now())),
    'features_by_state', coalesce((select jsonb_object_agg(state, n) from (select state, count(*) as n from public.features group by 1) q), '{}'::jsonb)
  ) into v;
  return v;
end;
$$;

create function public.platform_pilot_overview() returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select o.id as org_id, o.name, o.created_at, (current_date - o.created_at::date) as days_in_pilot,
           (select count(*) from public.facilities f where f.org_id = o.id and f.archived_at is null) as facilities,
           (select count(*) from public.assets a where a.org_id = o.id and a.status <> 'retired') as assets,
           (select count(*) from public.staff s where s.org_id = o.id and s.active) as staff,
           (select count(*) from public.asset_events e where e.org_id = o.id and e.created_at >= now() - interval '14 days') as events_14_days,
           (select max(e.created_at) from public.asset_events e where e.org_id = o.id) as last_activity,
           (select count(*) from public.entitlement_grants g where g.org_id = o.id and g.revoked_at is null and g.expires_at > now()) as grants,
           (b.suspended_at is not null) as suspended
      from public.organizations o left join public.org_billing b on b.org_id = o.id
     where coalesce(b.plan_key, 'pilot') = 'pilot' order by o.created_at desc limit 200) x), '[]'::jsonb);
end;
$$;

revoke all on function public._org_override_guard(), public._org_override_active(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.platform_audit_search(text, text, date, date, integer), public.platform_audit_actions(),
  public.platform_org_override_set(uuid, text, text, integer, text), public.platform_org_override_end(uuid, text),
  public.platform_support_note_add(uuid, text), public.platform_org_detail(uuid), public.platform_dashboard(), public.platform_pilot_overview()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_audit_search(text, text, date, date, integer), public.platform_audit_actions(),
  public.platform_org_override_set(uuid, text, text, integer, text), public.platform_org_override_end(uuid, text),
  public.platform_support_note_add(uuid, text), public.platform_org_detail(uuid), public.platform_dashboard(), public.platform_pilot_overview()
  to authenticated;
