# Runbook: bringing production up to date (the pilot go-live)

**Status: written and rehearsed, NOT yet carried out.** Nothing here changes production until you say "go" in the conversation (CLAUDE.md rule 6). Each part below is a separate approval, so you can stop after any of them.

**Update 6 Dec 2026: this runbook was written when 23-25 migrations were pending. The count is now 35 (production has the first 5 of 40; the newest is `20261231000800_dock_security_review`). The latest rehearsal (`scripts/rehearse-upgrade.mjs`, local) passes 56 of 56 checks. The release-gate wrapper is `PRODUCTION_RELEASE_PLAN.md`; where numbers below disagree, that file and `LAUNCH_READINESS.md` win.**

**Update 8 Dec 2026: the rehearsal was re-run on real Postgres against the current code. Production is still at the first 5 migrations and 72 are now pending (77 in total, newest `20270110000400_emergency_controls`). Result: all 72 applied in order (slowest 184 ms), 93 of 93 checks passed (every row kept, owner role kept, legacy-credential and name-scrubbing effects as described below, row-level security and pinned search paths intact, no direct app writes, history tables still append-only). Still not proven: hosted Supabase behaviour on production itself. Nothing has been applied to production.**

Plain-English summary: production is five migrations behind the code (older text said twenty-three; it is now thirty-five). It holds almost nothing real: 1 organisation, 1 facility, 1 staff member, 6 assets, 6 history rows (checked 3 Dec 2026, read-only). That is why this is low risk, and why it is best done **now, before real customers exist**.

## What the rehearsal showed (`node scripts/rehearse-upgrade.mjs`, 3 Dec 2026)

A throwaway local Postgres was built to production's exact state (the first five migrations), loaded with production-shaped data, then the twenty-five pending migrations were applied in order. 46 checks passed: every migration applied (each in under 25 ms at this size); all rows kept (organisation, facility, assets, history, audit log, staff, manager and their owner role); asset statuses unchanged; every table still has row-level security; every security-definer function still pins its search path; no app role can write to a table directly; the three history tables cannot be deleted from or emptied.

**Two intended consequences you should expect:**
1. **The one existing staff member becomes a "legacy" credential.** They cannot collect or return until a manager issues a new setup code (Staff page, then "Issue setup code"). Same for anyone added before the upgrade.
2. **Staff names are removed from the saved copies of old history responses.** The history itself (who, when, what) is kept; this is the privacy change from M2.4.

**What the rehearsal did not prove:** it ran on a local database that imitates Supabase, not on hosted Supabase; it did not run the app. Hosted behaviour was proven separately on staging (all 15 migrations applied through the same Supabase API, then browser and attack tests).

## Before you start (you, once)

| # | Task | Why |
| --- | --- | --- |
| 1 | Upgrade the production Supabase project from the free plan | The free plan has **no backups**. There is no database rollback without one. Do this first. |
| 2 | Pick a quiet time (early morning, no one collecting equipment) | Between applying the migrations and the new app going live (about 10 minutes), staff scanning a label sees an error. |
| 3 | Tell the one existing user in advance | They will need a new setup code and a second step on their phone. |

## Part 1: take a safety snapshot (I do this, read-only)

1. Record the migration list and the row counts of every table (read-only queries).
2. Export every table's rows to a file kept outside the repository. Production is tiny, so this takes seconds and gives a manual way back if something is wrong.
3. Run the fingerprint query (`scripts/staging-fingerprint.sql`) with production's organisation and facility ids and keep the output.

## Part 2: rotate the PIN secret (needs your approval)

The production `PIN_PEPPER` was generated in a chat session, so treat it as exposed. Because the upgrade already resets every staff credential, **rotating now costs nothing extra**.

1. I generate a new value locally with `openssl rand -hex 32` and never print it into chat or the repository.
2. You paste it into Vercel: Project, Settings, Environment Variables, `PIN_PEPPER`, Production only. (Or use the secure form: I will not see it.)
3. Also set `CRON_SECRET` (another `openssl rand -hex 32`) if you want the scheduled job.
4. Do **not** redeploy yet; the new value takes effect with the deploy in Part 4.

## Part 3: apply the migrations (needs your approval)

Apply in filename order, one at a time, through the Supabase API (production's history numbers differ from the file names; see `docs/DEPLOYMENT.md` section 4 for the drift note). Apply `20261204` to `20261214`, `20261216_outbox_retention`, `20261217_billing_foundations`, `20261218_platform_operator` and `20261219_org_offboarding`, `20261220_org_overview`, `20261221_note_redaction`, `20261222_move_and_archive` `20261223_maintenance_roles_jobs`, `20261224_team_list`, `20261225_platform_clients`, `20261226_nfc_badges`, `20261227_plan_registry_entitlements` and `20261228_customer_activation` now. **Before applying `20261228`, review the organisations it will turn into approved pilots** (`select id, name from organizations where id not in (select org_id from org_billing)`); the statement converts every one of them, and nothing else, to an explicit unlimited pilot. **Hold `20261215_mfa_enforcement` until Part 5.** After each one, check it reported success and list the migrations. If any fails: stop, do not continue, tell me; nothing later depends on being rushed.

## Part 4: deploy the new app (needs your approval, straight after Part 3)

1. Merge `dev/commercial-programme` into `main` (the merge itself needs your approval; a draft pull request first lets GitHub run the checks).
2. Vercel deploys `main` to production. Watch the build.
3. Smoke test, in this order:
   - Home page and `/login` load.
   - Log in as the existing manager. Because they are an owner they are sent to set up an authenticator app; scan, enter the code.
   - Staff page: issue a setup code for the existing staff member; complete the first-PIN screen as them; collect and return one item with a QR label.
   - Settings, Inspections and Facilities pages load.
   - Production error logs (Vercel) show no new errors.

## Part 5: switch on the database-side second-step rule (needs your approval)

Only after the manager has enrolled and the smoke test passed, apply `20261215000100_mfa_enforcement.sql`. From then on a password alone cannot reach data, even by calling the database directly. Re-test: log out, log in, enter a code, open the board. (If anyone is locked out, see "Lost phone" in `docs/DEPLOYMENT.md` section 7.)

## Part 6: afterwards

1. Run the Supabase security and performance advisors; I report any new warnings.
2. Turn on the scheduled job only when you decide how often (free Vercel plan: once a day at most) and an email provider exists; until then it queues nothing useful.
3. Update `docs/PROGRESS.md` and `docs/DEPLOYMENT.md` with what really happened (times, results), including anything that did not go to plan.

## If something goes wrong

- **A migration fails halfway:** stop and report. I have not verified that the Supabase API wraps each migration in a single transaction, so after any failure I check the actual state (tables, functions, constraints, the migration list) before doing anything else, and fix forward with a new migration (never edit an applied one). The Part 1 export is the manual way back.
- **New app has a bug:** redeploy the fix. Rolling the app back to the old version is **not** a safe fix after Part 3, because the old app calls staff sign-in functions that no longer exist.
- **Data looks wrong:** compare with the Part 1 export and fingerprint. With backups on (task 1) a restore to a new project is possible through the Supabase dashboard; this has **not been rehearsed** (see below).
- **Manager locked out:** support reset in `docs/DEPLOYMENT.md` section 7.

## Restore drill (not done)

Cannot be done meaningfully on the free plan. Once the plan is upgraded: take a restore of production into a new, separate project, run the fingerprint and `e2e/staging-isolation.mjs` against it, delete the project. Record time taken. Until this is done, treat backups as unverified.
