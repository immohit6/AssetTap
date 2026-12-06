# Production release plan (release candidate)

Status: **plan only. Nothing has been applied to production.** Every step marked (A) needs your explicit approval in the conversation at that moment. The detailed, rehearsed procedure is `RUNBOOK_PRODUCTION_UPGRADE.md`; this document is the gate-by-gate wrapper. Updated 6 Dec 2026.

## Baseline
- Production app: Vercel `assettap.vercel.app`, deployed from `main` (`1b1cac1`). Production database `assettap-prod` (Sydney) holds the **first 5 of 40** migrations and almost no data (1 organisation, 1 facility, 1 staff member, 6 assets, as of 3 Dec; **re-check at release**). Free Supabase plan: no backups.
- Release candidate = an integration branch containing the app branch and, if approved, the website branch. **Not created yet** (LAUNCH_BLOCKERS 6).

## Migrations to apply, in filename order (35)
`20261204000100_rbac` ... `20261231000800_dock_security_review` (full list: `ls supabase/migrations`). Dependencies are strictly sequential; none edits an earlier file (`scripts/migration-lint.mjs`). On 6 Dec all 35 exist on **staging**; staging's history names differ from the filenames (drift note in `DEPLOYMENT.md`). Apply through the Supabase API the same way, and record names. If the website branch is integrated, its colliding `20261203000100_platform_admin.sql` must be resolved first.

## Gated sequence
| Gate | Step | Evidence required | Approval |
| --- | --- | --- | --- |
| R0 | Upgrade Supabase plan; confirm backups exist | Owner confirms; Claude checks via API | (A) owner action |
| R1 | Restore drill: restore a backup into a scratch project and compare counts | Recorded result | (A) |
| R2 | Rotate `PIN_PEPPER` in Vercel (Production + Preview), do not redeploy yet; rotate any secret ever pasted into chat | Owner confirms | (A) |
| R3 | Freeze: tag the release candidate commit; full suite green on that exact commit (lint, typecheck, `npm test` with real Postgres, e2e, build, migration lint, upgrade rehearsal, `npm audit`) | CI + local output in `LAUNCH_READINESS.md` | no |
| R4 | Snapshot production (row counts, table exports kept outside the repo, fingerprint) | Files recorded | (A) |
| R5 | Apply migrations in order to production; after each batch run the fingerprint check | Fingerprint equals the rehearsal | (A) |
| R6 | Deploy the application (promote the verified build). Order: database first, application second, because the new app needs the new functions and the old app tolerates the new database. Expected gap: about 10 minutes during which a staff scan on the old app may fail | Vercel deployment id | (A) |
| R7 | Re-issue the existing staff member's setup code; owners/admins enrol MFA | Manual | (A) |
| R8 | Smoke tests on production with fictional records only: sign-in, collect, return, ledger entry, manager pages, plan page, security advisor | Recorded | no |
| R9 | Monitor 24 hours: Vercel logs, Supabase logs and advisors, daily job result | Recorded | no |

## Downtime
Database changes are additive and quick (rehearsal: each under 25 ms at this size). Only the R5 to R6 gap matters; schedule early morning.

## Rollback criteria and method
- **Before R6 deploy:** any failed fingerprint, advisor regression or failed smoke test: stop; restore from R4 snapshot if data changed (production is tiny); the old app keeps working because migrations are additive, except that `perform_asset_action` and sign-in functions are replaced (see runbook "Rollback").
- **After R6:** promote the previous Vercel deployment (instant). Database stays forward-only; fix forward with a new migration.
- Staff credentials: the single legacy credential needs a new setup code regardless of rollback.

## Not part of this release
Live Stripe, email provider activation, physical docks (hardware-neutral backend only), website merge (separate approval).
