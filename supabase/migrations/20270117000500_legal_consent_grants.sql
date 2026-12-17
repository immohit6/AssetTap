-- Follow-up to 20270117000400: the trigger function is not callable by app roles, and the version foreign key has a covering index.
revoke all on function public.legal_immutable() from public, anon, authenticated, service_role;
create index legal_acceptances_version on public.legal_acceptances (doc, version);
