-- AssetTap LOCAL DEVELOPMENT seed. Fictional data only. NEVER run this against a real environment.
--
-- Demo manager login:  manager@wattle.example / demo-password-123
-- Demo staff sign-ins (Employee ID + PIN; only valid when your .env has PIN_PEPPER=dev-only-pepper-not-a-secret):
--   alex-demo / 111111, sam-sample / 222222, jo-placeholder / 333333

-- SAFETY GUARD (audit finding S-9): this script creates a known demo login and uses a development pepper.
-- It refuses to run unless you opt in explicitly AND the database holds no real organisations.
--   psql ... -c "set assettap.allow_seed = 'yes'" -f supabase/seed.sql      (or PGOPTIONS="-c assettap.allow_seed=yes")
do $$
begin
  if coalesce(current_setting('assettap.allow_seed', true), '') <> 'yes' then
    raise exception 'Refusing to seed: this script creates a known demo login and uses a development pepper. Run it only on a disposable local database, with assettap.allow_seed set to yes.';
  end if;
  if exists (select 1 from public.organizations where id <> '00000000-0000-4000-8000-0000000000a1') then
    raise exception 'Refusing to seed: this database already contains real organisations.';
  end if;
end $$;

do $$
declare
  v_user constant uuid := '00000000-0000-4000-8000-000000000001';
  v_org constant uuid := '00000000-0000-4000-8000-0000000000a1';
  v_fac constant uuid := '00000000-0000-4000-8000-0000000000f1';
  v_pepper constant text := 'dev-only-pepper-not-a-secret';
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change)
  values (
    '00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated',
    'manager@wattle.example', extensions.crypt('demo-password-123', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '')
  on conflict (id) do nothing;

  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_user, v_user::text, 'email',
          jsonb_build_object('sub', v_user::text, 'email', 'manager@wattle.example'), now(), now(), now())
  on conflict do nothing;

  insert into public.organizations (id, name) values (v_org, 'Demo Care Group') on conflict do nothing;
  insert into public.memberships (user_id, org_id, role) values (v_user, v_org, 'owner') on conflict do nothing;
  insert into public.facilities (id, org_id, name, timezone, overdue_hours)
    values (v_fac, v_org, 'Wattle House', 'Australia/Melbourne', 12) on conflict do nothing;

  with d(ref, pin, name) as (values ('alex-demo', '111111', 'Alex Demo'), ('sam-sample', '222222', 'Sam Sample'), ('jo-placeholder', '333333', 'Jo Placeholder')),
  p as (
    insert into public.people (org_id, employee_ref, credential_state, pin_hash, pin_set_at)
    select v_org, d.ref, 'active', encode(extensions.hmac('pin:v1:' || v_org::text || ':' || d.ref || ':' || d.pin, v_pepper, 'sha256'), 'hex'), now() from d
    on conflict do nothing
    returning id, employee_ref)
  insert into public.staff (org_id, facility_id, display_name, person_id)
  select v_org, v_fac, d.name, p.id from p join d on d.ref = p.employee_ref;

  insert into public.assets (org_id, facility_id, name, category, short_code, qr_token) values
    (v_org, v_fac, 'Ward phone 1',        'Phone',         'WPH001', public._new_qr_token()),
    (v_org, v_fac, 'Ward phone 2',        'Phone',         'WPH002', public._new_qr_token()),
    (v_org, v_fac, 'Walkie-talkie A',     'Walkie-talkie', 'WTA001', public._new_qr_token()),
    (v_org, v_fac, 'Walkie-talkie B',     'Walkie-talkie', 'WTB001', public._new_qr_token()),
    (v_org, v_fac, 'Medication room key', 'Key',           'KEY001', public._new_qr_token()),
    (v_org, v_fac, 'Activities tablet',   'Tablet',        'TAB001', public._new_qr_token())
  on conflict do nothing;
end;
$$;
