-- Operator-sent password reset link (owner request, 30 Dec 2026).
--
-- A platform owner or service administrator can send a customer manager the normal "reset your password" email.
-- The operator never sets, sees or copies a password or a link: the database only authorises and logs the send, and
-- returns the e-mail address already on the account, which is the only place the app sends the link (Supabase Auth
-- sends it, expiring after an hour). The person still needs their authenticator code afterwards if they have one.
--
-- Rules, all checked here, not in the browser:
--   * the caller has the "mfa_recovery" platform permission (owner or service administrator), signed in with a code
--     in the last 10 minutes;
--   * the account belongs to a customer organisation, is not platform staff, and is not the caller's own;
--   * the caller records how they confirmed the person (call-back on the phone number on file), 10 to 300 characters;
--   * at most 3 links for one account in an hour;
--   * every lookup and every send is written to the platform audit log.
-- Additive only: two new functions, nothing changed.

create function public.platform_password_reset_lookup(p_email text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  u auth.users;
  v jsonb;
begin
  if not public._platform_can('mfa_recovery') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if char_length(v_email) not between 3 and 254 or position('@' in v_email) = 0 then raise exception 'Enter the email address on the customer''s account'; end if;
  select * into u from auth.users where lower(email) = v_email limit 1;
  insert into public.platform_audit_log (actor_user_id, action, detail) values ((select auth.uid()), 'password_reset_lookup', left(coalesce(u.id::text, 'no account'), 200));
  if u.id is null then return jsonb_build_object('found', false); end if;
  select jsonb_build_object(
    'found', true, 'user_id', u.id, 'email', u.email,
    'full_name', left(coalesce(u.raw_user_meta_data ->> 'full_name', ''), 120),
    'phone_on_file', left(coalesce(u.raw_user_meta_data ->> 'phone', ''), 40),
    'is_platform_staff', exists (select 1 from public.platform_admins p where p.user_id = u.id),
    'is_self', u.id = (select auth.uid()),
    'organisations', (select coalesce(jsonb_agg(jsonb_build_object('name', o.name, 'role', m.role) order by o.name), '[]'::jsonb)
                        from public.memberships m join public.organizations o on o.id = m.org_id where m.user_id = u.id),
    'has_authenticator', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'),
    'sent_last_hour', (select count(*) from public.platform_audit_log a
                         where a.action = 'password_reset_link_sent' and a.detail like u.id::text || '%' and a.created_at > now() - interval '1 hour'))
  into v;
  return v;
end;
$$;

create function public.platform_request_password_reset(p_user uuid, p_verification text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_op uuid := (select auth.uid());
  v_verification text := trim(coalesce(p_verification, ''));
  u auth.users;
  v_org uuid;
  v_recent integer;
begin
  if not public._platform_can('mfa_recovery') then raise exception 'Not authorised' using errcode = '42501'; end if;
  if not public._recent_mfa(10) then raise exception 'Enter your authenticator code again to do this' using errcode = '42501', hint = 'reauth_required'; end if;
  select * into u from auth.users where id = p_user;
  if u.id is null or coalesce(u.email, '') = '' then raise exception 'No account has that e-mail address'; end if;
  if u.id = v_op then raise exception 'Use Forgot password to reset your own password'; end if;
  if exists (select 1 from public.platform_admins where user_id = u.id) then
    raise exception 'Platform staff accounts are recovered only through the separate platform recovery procedure';
  end if;
  select m.org_id into v_org from public.memberships m where m.user_id = u.id order by m.created_at limit 1;
  if v_org is null then raise exception 'This account does not belong to a customer organisation'; end if;
  if char_length(v_verification) not between 10 and 300 then
    raise exception 'Record how you confirmed who this person is (10 to 300 characters)';
  end if;
  select count(*) into v_recent from public.platform_audit_log a
    where a.action = 'password_reset_link_sent' and a.detail like u.id::text || '%' and a.created_at > now() - interval '1 hour';
  if v_recent >= 3 then raise exception 'Three reset links have already been sent to this person in the last hour. Ask them to use the newest one'; end if;
  insert into public.platform_audit_log (actor_user_id, action, detail, org_id)
    values (v_op, 'password_reset_link_sent', left(u.id::text || ': ' || v_verification, 200), v_org);
  return jsonb_build_object('email', u.email);
end;
$$;

revoke all on function public.platform_password_reset_lookup(text), public.platform_request_password_reset(uuid, text) from public, anon;
grant execute on function public.platform_password_reset_lookup(text), public.platform_request_password_reset(uuid, text) to authenticated;
