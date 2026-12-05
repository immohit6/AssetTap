-- Staging only. Fingerprint of every row that mentions an organisation or facility id, per public table.
-- Run before and after an attack test; identical output means nothing in that organisation changed.
-- Replace the two ids below (organisation, facility).
select string_agg(c.relname || ':' || (xpath('/row/h/text()', query_to_xml(format($q$select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) h from public.%I t where t::text like '%%<ORG_ID>%%' or t::text like '%%<FACILITY_ID>%%'$q$, c.relname), false, true, '')))[1]::text, ',' order by c.relname) as fingerprint
  from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r', 'v');
