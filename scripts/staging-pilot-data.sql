-- AssetTap STAGING ONLY: fictional pilot data (30 employees, 10 phones, 5 radios, 5 key sets).
-- Never run against production. Safe to run twice: it does nothing if the organisation already exists.
-- People start as 'setup_pending' with no PIN (a manager issues setup codes), so no credential is stored here.
do $$
declare
  o uuid; f uuid; p uuid; i int;
begin
  if exists (select 1 from public.organizations where name = 'Pilot Test Org (fictional)') then
    raise notice 'Pilot data already present; nothing done.';
    return;
  end if;
  insert into public.organizations (name) values ('Pilot Test Org (fictional)') returning id into o;
  insert into public.facilities (org_id, name, timezone) values (o, 'Sunny Gardens Aged Care (fictional)', 'Australia/Sydney') returning id into f;

  for i in 1..30 loop
    insert into public.people (org_id, employee_ref, credential_state) values (o, 'E' || lpad(i::text, 3, '0'), 'setup_pending') returning id into p;
    insert into public.staff (org_id, facility_id, display_name, employee_ref, person_id)
      values (o, f, 'Test Employee ' || lpad(i::text, 2, '0'), 'E' || lpad(i::text, 3, '0'), p);
  end loop;

  for i in 1..10 loop
    insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
      values (o, f, 'Ward phone ' || i, 'Phone', public._new_short_code(f), public._new_qr_token());
  end loop;
  for i in 1..5 loop
    insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
      values (o, f, 'Radio ' || i, 'Radio', public._new_short_code(f), public._new_qr_token());
  end loop;
  for i in 1..5 loop
    insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
      values (o, f, 'Key set ' || i, 'Keys', public._new_short_code(f), public._new_qr_token());
  end loop;
end $$;
