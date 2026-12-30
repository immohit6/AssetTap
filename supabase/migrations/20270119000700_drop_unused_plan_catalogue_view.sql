-- Audit finding (30 Dec 2026): staging has a view, public.public_plan_catalogue, that was created by hand (staging migration 20261212104948)
-- and has no file in this repository. It is SECURITY DEFINER (it skips row security), signed-out visitors can read it, and nothing in the
-- app uses it: the pricing page reads the published catalogue through get_plan_catalogue on the server.
-- Removing it brings staging back in line with the code. A database that never had it is unchanged.
drop view if exists public.public_plan_catalogue;
