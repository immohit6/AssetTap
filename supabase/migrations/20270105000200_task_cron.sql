-- Stage 5, part 1: run occurrence generation every 15 minutes inside the database (pg_cron), so it needs no paid Vercel cron (D-053).
-- Where the pg_cron extension is not available (for example the test database), this does nothing and the server can call
-- generate_task_occurrences() instead. Safe to run twice: the job is replaced by name.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'assettap-generate-tasks';
    perform cron.schedule('assettap-generate-tasks', '*/15 * * * *', 'select public.generate_task_occurrences()');
  end if;
end;
$$;
