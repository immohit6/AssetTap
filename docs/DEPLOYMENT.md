# Deployment, migration and recovery

Facts marked **[verified]** were checked directly on 2 Dec 2026 (headers, logs, database queries). Facts marked **[unverified]** could not be checked from the development environment and must be confirmed by the owner in the provider dashboards. Nothing here authorises a production change: see "Approvals" in `CLAUDE.md`.

## 1. Environments

| | Production | Staging | Old test |
| --- | --- | --- | --- |
| Purpose | Live service (currently test data only) | Pre-release verification, e2e, Stripe test mode | Legacy scratch project |
| App host | Vercel, `https://assettap.vercel.app`, built from `main` **[verified]** Vercel project `assettap-staging`, `https://assettap-staging.vercel.app`, created 7 Dec 2026, serving the staging database; production branch set to the newest `dev/stage*` branch while Stages 2 to 7 are reviewed (see `docs/STAGING_SITE_SETUP.md`) | n/a |
| Function region | `syd1` via `vercel.json` **[verified]** (`x-vercel-id: iad1::syd1::…`) | `syd1` | n/a |
| Database | Supabase `assettap-prod`, ap-southeast-2 (Sydney), Postgres 17.12, healthy **[verified]** | Supabase `assettap-staging` (`nzpdleornpwpovtthebb`), ap-southeast-2 (Sydney), created 2 Dec 2026 **[verified]** | Supabase "ASSET TAP", ap-northeast-1 (Tokyo), **paused** 2 Dec 2026 to free a slot on the free plan |
| Contents | 1 organisation, 1 staff, 6 assets, 6 events, 5 audit rows (test) **[verified]** | all 13 migrations applied in order; fictional pilot data loaded (30 people, 20 items: 10 phones, 5 radios, 5 key sets) **[verified]** | test only; do not use for real data |
| Domain | `assettap.vercel.app` (free Vercel address). **Custom domain not set up.** QR labels embed this address: do not print real labels until the final domain is live. | `staging.<domain>` | n/a |

A third Supabase project ("immohit6's Project", Singapore) exists and is paused; it is unrelated.

## 2. Environment variables

| Name | Where set | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel | Project URL (public). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel | Publishable key (public by design; RLS protects data). |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel, **Sensitive** | The project's secret key. Server only. The build fails if client code references it. Holds the value of the Supabase `sb_secret_…` key. |
| `PIN_PEPPER` | Vercel, **Sensitive** | 16+ chars, ideally 64 random. Server only. **Changing it invalidates every stored staff credential** (see rotation). |
| `APP_URL` | Vercel | Public base URL, no trailing slash; used for QR labels and kiosk links. Changing it breaks printed labels. |
| `STAFF_PASSKEYS_ENABLED` | Vercel | Set to `1` to let staff add and use passkeys on their own phones. **Off when empty.** Do not set it in production until the owner approves (decision D-088). |
| `ALLOW_CUSTOMER_DELETE` | Vercel | Set to `1` to switch on the platform owner's Delete customer action. **Off when empty. Staging only until the owner approves** (decision D-093). The database also needs a fresh authenticator code, the exact name and no live subscription. |
| `WEBAUTHN_RP_ID` | Vercel (optional) | Host name passkeys belong to (no scheme or port). Defaults to the host of `APP_URL`. Changing it later makes existing passkeys stop working (PIN sign-in still works). |
| `WEBAUTHN_ORIGINS` | Vercel (optional) | Comma-separated exact origins passkeys may be used from, each `https://...` on the relying-party host. Defaults to the origin of `APP_URL`. |

**Scheduled job.** `vercel.json` schedules `/api/jobs/notifications` once a day (19:00 UTC). Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically when a `CRON_SECRET` variable exists, so set it (32+ random characters, Sensitive) before deploying; without it the route answers 404 to everyone and the job does nothing. The free plan allows daily schedules only; a more frequent one would make the deployment fail on that plan.

Planned additions are tracked per phase (Resend key, Stripe keys and webhook secret, cron secret, Sentry DSN). Never commit values; `.env.example` holds placeholders only.

**Pepper rotation.** The production pepper was generated in a chat session and appears in that transcript. It protects against database theft only, and production currently holds a single test staff member, so rotation is cheap **now** and expensive later. Procedure today: set a new `PIN_PEPPER` in Vercel, redeploy, then reset or re-import staff credentials (existing hashes stop matching). Phase 2 adds a stored `pepper_version` per credential so future rotations can be gradual.

## 3. Deploy procedure

1. Work on a branch; open a PR. CI must pass: lint (+secret scan), typecheck, tests (including real Postgres), build, `npm audit --audit-level=high`.
2. Merge to `main` (owner approval). Vercel builds and deploys automatically; check that the commit status "Vercel" is `success`.
3. Verify: pages return 200, `/manage` redirects to login when signed out, an invalid QR URL shows "Label not valid" (proves the app reaches the database), headers present (CSP, HSTS, nosniff, frame deny), dynamic pages report `syd1`.
4. **Rollback (app):** Vercel dashboard, Deployments, previous good deployment, "Promote to Production" (instant). Re-run the checks above.

Once staging exists, every change deploys to staging first and production only after staging verification and owner approval.

## 4. Database migrations

Rules: additive, forward-only, tested first (PGlite suite with emulated Supabase roles plus the real-Postgres suite). Never edit an applied migration. No destructive statements against production without explicit owner approval and a verified backup.

Procedure: write `supabase/migrations/<timestamp>_<name>.sql` and tests; run the full suite; apply to staging; verify (including a structural fingerprint comparison of tables, columns, indexes, constraints, policies, triggers, functions and privileges against the test run); apply to production with approval; record the result in `docs/PROGRESS.md`.

**History-drift caveat [verified].** Production and the old test project received the four migrations through the Supabase API, which records its own version numbers (for example `core_schema`, `functions`, `security_hardening`, `staff_bulk_import`). The repository files are named `20261201000100_…`, `20261201000200_…`, `20261202000100_…`, `20261202000200_…`. If the Supabase CLI (`supabase db push`) is ever used, run `supabase migration repair` first or it will try to re-apply them. Until then apply new migrations through the same API route and keep the structural fingerprint check.

Applied on 2 Dec 2026 with the owner's approval: `20261203000100_integrity_patch.sql` (recorded by the Supabase API as `integrity_patch`). Rehearsed first on the old Tokyo test project, then production (`assettap-prod`). Verified on production afterwards: 3 new foreign keys, 13 new indexes, all SECURITY DEFINER functions still pin `search_path`, RLS still on all 10 tables, `anon` cannot execute staff functions while `service_role` can, event and custody data unchanged (6 events, 0 open), security advisor unchanged from baseline (plus a WARN that leaked-password protection is off in Supabase Auth: owner setting, tracked in section 6).

Pending for production (owner approval needed): `20261204000100_rbac.sql` (roles and permissions). It changes the memberships role constraint, converts `manager` members to `org_admin`, adds two tables, replaces 12 manager functions and 9 read policies. Rehearse on the Tokyo test project first, then verify as for the previous patch.

Also pending (owner approval needed, apply AFTER `20261204000100`): `20261205000100_credentials.sql`. It adds the `people` table, links every staff row to a person (legacy state), replaces the staff sign-in functions (`perform_asset_action` has a new signature; `create_staff`, `create_staff_bulk`, `set_staff_pin` changed or removed), and drops the facility-wide lockout. **The app code and this migration must go live together**: old app code calls functions that no longer exist, and the new app code needs the new ones. Deploy order: apply the migration, deploy the app straight after (a few minutes of staff sign-in downtime), then issue setup codes. Rehearse on the Tokyo test project first.

Also pending (owner approval needed, apply AFTER `20261205000100`): `20261206000100_ledger_privacy.sql`. It replaces the append-only trigger functions and `perform_asset_action`, adds `anonymise_staff`, and runs a one-off scrub that removes `staff_name` from stored responses (6 test events in production today). Rows, timestamps and ids are untouched.

Also pending (owner approval needed, apply AFTER `20261206000100`): `20261207000100_shifts_due.sql`. Adds shift and due-time rules, back-fills `custody.due_at` for equipment already out, replaces `perform_asset_action` and the `asset_board` view.

Also pending (owner approval needed, apply AFTER `20261207000100`): `20261208000100_transfers.sql`. Adds the `transfers` table and hand-over functions, a `related_staff_id` column on `asset_events`, new event types, a new `perform_asset_action` signature (one extra optional argument; old signature dropped), `manager_transfer`, and an updated `manager_asset_action`. App and database must go live together.

Also pending (owner approval needed, apply AFTER `20261208000100`): `20261209000100_missing.sql`. Adds the `missing` asset status and two manager functions, and replaces `perform_asset_action`.

Also pending (owner approval needed, apply AFTER `20261209000100`): `20261210000100_asset_import_reports.sql`. Adds two indexes on assets, `create_assets_bulk` and `utilisation_report`. Safe and additive.

Also pending (owner approval needed, apply AFTER `20261210000100`): `20261211000100_notifications.sql`. Adds alert settings (off by default), the notification queue and the sweep/claim/complete functions (service role only). New optional environment variable `CRON_SECRET` (32+ random characters, Vercel Sensitive) for the job route; without it the route answers 404 to everyone. Nothing is sent until an e-mail provider is added.

Also pending (owner approval needed, apply AFTER `20261211000100`): `20261212000100_maintenance.sql`. Adds inspection plans and records (append-only), three manager functions, a collect check inside `perform_asset_action`, inspection-due alerts in `sweep_alerts`, and the `maintenance` email preference. App and database must go live together.

Also pending (owner approval needed, apply AFTER `20261212000100`): `20261213000100_facilities.sql`. Adds the `manage_facilities` permission for owners and administrators, `create_facility`, `update_facility` and `assign_staff_to_facility`. App and database must go live together.

Also pending (owner approval needed, apply AFTER `20261213000100`): `20261216000100_outbox_retention.sql` (adds `purge_old_notifications`, called by the scheduled job; applied to staging) and `20261215000100_mfa_enforcement.sql` (apply LAST: it needs the app deployed with the `/mfa` page first, otherwise an enrolled manager is locked out; it only affects people who have enrolled an authenticator) and `20261214000100_auto_missing.sql`. Adds the optional `auto_missing_days` facility setting (off), `set_auto_missing` and `auto_flag_missing` (service role only, called by the job route). App and database must go live together.

Applied to staging on 3 Dec 2026 (these two, then also `20261219` offboarding and `20261220` overview; the plan page, overview page and operator page were browser-checked on staging with accessibility scans; the attack script passes 187 checks; all through the Supabase API; the attack script then passed 185 checks, security advisors showed only the same known notes). Also pending for production (apply after `20261216`; both are additive and change nothing for existing organisations): `20261217000100_billing_foundations.sql` (plans, billing state, plan limits on growth, event ledger) and `20261218000100_platform_operator.sql` (operator tables and counts-only overview). Operators are added by SQL only, e.g. `insert into public.platform_admins (user_id) values ('<user id>')`, and need a verified authenticator. Stripe test-mode setup (when the owner has an account): add `STRIPE_WEBHOOK_SECRET` in Vercel (Production and Preview), point Stripe's webhook at `/api/stripe/webhook`; leave `STRIPE_ALLOW_LIVE` unset.

Never run `supabase/seed.sql` outside a disposable local database (it now refuses unless `assettap.allow_seed=yes` is set and the database holds no real organisations): it creates a demo manager login and uses a known development pepper.

## 5. Backups and recovery

**Current state [unverified]:** the Supabase plan tier of `assettap-prod` and whether daily backups or point-in-time recovery (PITR) are enabled could not be read from the development environment. Free-tier projects have no usable backups and pause after inactivity. This is the first thing the owner must confirm.

**Required before real customer data:**

| Item | Target |
| --- | --- |
| Plan | A paid Supabase plan with daily backups; PITR add-on recommended |
| Recovery point objective | <= 15 minutes with PITR (else <= 24 hours, which is not recommended for custody records) |
| Recovery time objective | <= 4 hours |
| Independent copy | Weekly encrypted `pg_dump` stored outside Supabase (owner provides storage) |
| Restore drill | Quarterly, and before launch: restore into an **isolated** project or local Postgres, run the structural fingerprint and a record-count/checksum comparison, record the result in `docs/RELEASE_READINESS.md` |

**Restore drill procedure (works today on a local database, no production access needed):** create a scratch Postgres, apply the emulated-role bootstrap (`tests/db/bootstrap.sql`) and the migrations, restore the dump, verify `custody` has no asset with two open rows, `asset_events` row count matches, RLS enabled on all tables, and the append-only triggers exist.

**Incident basics:** (1) stop the harm (Vercel rollback; revoke a kiosk; rotate a leaked key), (2) preserve evidence (do not delete logs or ledgers), (3) assess whether personal information was exposed (staff names and timestamps are personal information), (4) notify as required (Australian Notifiable Data Breaches scheme: written procedure to be completed in Phase 7 with professional review), (5) record in `docs/DECISION_LOG.md`.

## 6. Provider configuration still to be verified in dashboards [unverified]

Supabase Auth: Site URL and redirect URLs equal to the production address (or domain); "Confirm email" on; custom SMTP configured (built-in sender is heavily rate-limited); password policy and leaked-password protection; MFA enabled; session time-box/inactivity settings. Vercel: plan suitable for commercial use (the free Hobby plan is non-commercial), environment variables set per environment, production branch `main`, custom domain, Node version >= 22.12. GitHub: branch protection on `main` (required status check `checks`), secret scanning and Dependabot alerts enabled (the API reported alerts disabled), repository visibility.

## 7. Staging (database created and loaded 2 Dec 2026; rest of the plan open)

**Rehearsal result.** All 13 migrations were applied to `assettap-staging` in filename order through the Supabase API (the same route production uses), as a dry run of the production rollout of the eleven pending migrations. Afterwards: 17 public tables, all with row-level security; 56 public functions; every `security definer` function has a pinned `search_path`; 28 role-permission rows. A behavioural smoke test (run inside a transaction that was rolled back, fictional data only) showed: first collect succeeds, a second person's collect is refused, hand-over offer and accept succeed, return succeeds, 4 ledger events written, no open custody left, nothing left behind in the tables.

**Structure comparison (3 Dec 2026).** A throwaway local Postgres was built from the repo's 13 migrations (with the test bootstrap's emulated Supabase roles) and fingerprinted against staging. Identical: columns (165), constraints (99), indexes (54), policies (15), row-level-security flags (17 tables), functions with their security-definer flag (56), views (2), triggers (4), table privileges (14) and per-role function execute rights (168). Function bodies were not byte-compared (comments were not preserved when pasted); they were covered by the behavioural smoke test instead. Caveats: the comparison is against an emulated Supabase, not production, and staging has not been compared with production.

**Pilot data.** `scripts/staging-pilot-data.sql` (staging only, safe to run twice) loaded a fictional organisation and site with 30 people (E001 to E030, no PINs; setup codes must be issued), 10 phones, 5 radios and 5 key sets.

**Staging brought current and manager pages browser-tested (3 Dec 2026).** Migrations 20261212 (inspections), 20261213 (facilities) and 20261214 (automatic missing) were applied to `assettap-staging` through the Supabase API; the new functions, the `auto_missing_days` column and the `manage_facilities` permission were confirmed present. Staging now has all 14 migrations; production still has only the first 3 of the programme. A staging-only owner account (`staging-owner@example.test`, password not recorded in the repository) was created in the fictional organisation. The built app was run locally against staging (public key only; no secret key was used) and `e2e/staging-manager.mjs` drove a real browser: signed in, loaded all 11 manager pages (no axe WCAG 2 A/AA violations on any, no page errors); added an inspection, recorded a pass, confirmed a pass with an unticked item is refused; added a facility, switched to it with the switcher and saw none of the first facility's inspections; saw the automatic-missing card. Not covered: staff pages on staging (need the service key), phone/tablet sizes for manager pages, role-limited managers (only the owner role was used), and a deployed Vercel staging site. Staging now holds a few test rows from these runs (inspections, a "Second Site" and "Third Site" facility).

**Two-step sign-in proven on staging (3 Dec 2026).** Migration 20261215 (`mfa_enforcement`) was applied to staging (15 migrations now). `e2e/staging-mfa.mjs` drove a real browser and the real Supabase Auth API: an owner with no authenticator is forced to set one up; a wrong code is refused at set-up and at sign-in; the right code opens the manager pages; every fresh sign-in asks for a code; and a password-only access token used directly against the database returns an empty facility list and is refused (HTTP 403) when it calls a manager function. The code page has no axe violations at desktop and phone width. The staging owner is now enrolled; the authenticator key is kept outside the repository. Not covered: facility manager/viewer roles on real Supabase, the set-up screen's QR state under axe, authenticator apps other than the test generator (it matches the RFC 6238 test vector), and brute-force limits (Supabase applies its own rate limits; not load tested).

**Cross-organisation attack test on staging (3 Dec 2026).** A second fictional organisation (B) with its own owner was created on `assettap-staging`. `e2e/staging-isolation.mjs` signed in as B's owner and attacked organisation A with only B's own token, talking to the Supabase API directly (the way a hostile logged-in manager could, skipping the app). 170 checks, all passed: (1) control: B sees only its own facility and asset; (2) reads of all 21 tables as B and as an anonymous visitor returned no organisation A rows, including lookups by A's ids; (3) inserts, updates and deletes against 14 tables were refused or changed nothing; (4) all 30 manager functions, called with A's ids, were refused with the permission error ("Not authorised"), including role changes, facility grants and creating things in A; the same functions on B's own ids were allowed (control); (5) staff-only and background functions (`perform_asset_action`, `auto_flag_missing`, `sweep_alerts`, `claim_notifications`, `complete_notification`) are not callable by a manager; (6) an anonymous visitor cannot call any manager function. A fingerprint (row count and hash) of every row belonging to A across all 21 tables was identical before and after. Not covered: staff and tablet sign-in attacks (need the service key), role-limited managers inside one organisation on staging (covered by the local database tests), forged or expired tokens, and the app layer (this test bypasses it on purpose). Staging now also holds organisation B, its owner (`attacker-owner@example.test`, password not kept in the repository) and one tablet record in organisation A. Re-run the fingerprint with the query in `scripts/staging-fingerprint.sql`.

**Upgrade rehearsal (3 Dec 2026).** `scripts/rehearse-upgrade.mjs` builds a throwaway local database at production's exact state (first five migrations; production holds 1 organisation, 1 facility, 1 staff member, 6 assets, 6 events, 5 audit rows, 1 manager, checked read-only), loads production-shaped data, applies the 13 pending migrations in order and checks the result: 34 of 34 passed (all rows kept, owner role kept, statuses unchanged, the existing staff member becomes a legacy credential as intended, names scrubbed from saved responses, row-level security everywhere, search paths pinned, no direct writes for app roles, history tables cannot be deleted or emptied). The step-by-step production procedure, with approvals, is `docs/RUNBOOK_PRODUCTION_UPGRADE.md`. Not proven: hosted production itself, and a restore from backup (production is on the free plan).

**Lost phone runbook (support only, staging or production).** Confirm the person's identity out of band, then in the Supabase SQL editor: `delete from auth.mfa_factors where user_id = (select id from auth.users where email = '<their email>');` They sign in with their password and are sent to set-up again. Record who asked and when.

Plan:

1. New Supabase project in Sydney named `assettap-staging` (separate keys; never reuse production secrets).
2. Apply all migrations; load fictional pilot data (30 employees, 10 phones, 5 radios, 5 key sets) with a generator in the repo.
3. Vercel: add a staging environment (preview deployments pointed at staging variables, or a separate project) with its own `PIN_PEPPER`, `APP_URL`, Stripe **test** keys.
4. Run the Playwright manager-flow suite against staging in CI (nightly and on release branches).
5. Production deploys are promoted from a verified staging build only.

**Update 6 Dec 2026 (owner approved "go apply to staging"):** staging now also has `20261226` (NFC badges), `20261227` (plan registry and entitlements) and `20261228` (customer activation), applied through the Supabase API in that order and recorded by the API under its own timestamps (`nfc_badges`, `plan_registry_entitlements`, `customer_activation`). Checked afterwards: the five plans are Essential $9.90/$99 (10 assets), Standard $19.90/$199 (30), Plus $39.90/$399 (100), plus the internal Pilot and Enterprise; the public catalogue returns exactly three plans; the three fictional organisations were grandfathered as approved pilots and none is left without a billing row; the catalogue and status functions are not callable by the anonymous role, and the checkout recorder is callable only by the server role. The security advisor shows only the expected notes (closed-by-design tables with no policies, signed-in-callable functions that check membership inside, leaked-password protection off); the performance advisor shows only unused-index notes on new, empty tables. Production is unchanged. Not yet done on staging: a browser run of the signup and billing screens, and anything involving real Stripe.

**Update 4 Dec 2026:** staging now also has `20261221` (note redaction), `20261222` (move and archive), `20261223` (maintenance roles and jobs) and `20261224` (team list), applied through the Supabase API after the owner approved. Checked afterwards: no table without row-level security, no security-definer function without a pinned search path, all 14 new functions and both job tables present. Production is unchanged (still the first five migrations).

**Update 5 Dec 2026: `20261225_platform_clients` applied to staging; roles and operator screens browser-checked.** Staging now has every migration in the repository (through `20261225`); production is unchanged. The built app was run locally against staging (public key only) and `e2e/staging-roles.mjs` drove a real browser with five fictional accounts (`roles-op@`, `roles-admin@`, `roles-tech@`, `roles-coord@`, `roles-mgr@example.test`; password and authenticator keys kept outside the repository). All checks passed, with axe (WCAG 2 A/AA) clean on every page visited:
- **Operator:** sets up an authenticator; the Organisations page has "Set up a client"; an e-mail with no account, the operator's own e-mail and someone who already belongs to an organisation are each refused in plain English; setting up "Roles Check Client" for the administrator works (operator = owner, administrator = administrator, one entry in the operator log and one in the client's admin log); the client is listed without personal data; the operator can open the client's Team page.
- **Administrator:** is asked to set up an authenticator, sees Team but not Plan, cannot change the owner or their own role and is not offered "Owner" or "Administrator" for others; gave a technician, a coordinator and a manager their roles and facility access; cannot see billing; the equipment list tick-all box ticks every active item and printing produced one label per item; the Live board has the print-all button.
- **Technician (no authenticator):** lands on Jobs, sees only Jobs in the menu, is bounced from Staff, History, Settings, Admin log and Tablets, saw the repair job raised by a reported fault, took it and marked it repaired, and it appeared under Finished.
- **Coordinator:** lands on Jobs, can create a job and assign it to the technician, sees Inspections, is kept away from Staff, Settings and the admin log.
- **Manager:** sees the board with the print button and no Team link, is refused the Team page, opens Staff, Jobs, Inspections and History.

**Finding.** An operator account with no organisation of its own is sent to "set up your organisation" after sign-in and cannot reach the authenticator set-up from there. The first time, open `/mfa` directly (it works for any signed-in account), finish set-up, then open `/platform`. Once the operator owns a client the normal route works. Not changed in code because the sign-in rules are deliberately simple.

**Not covered:** staff and tablet pages on staging (need the service key), phone and tablet sizes for these screens, inspection plans and inspection jobs through the browser, the daily job route, job e-mails (not built), and a deployed Vercel staging site. Staging now holds the fictional client "Roles Check Client" with its five accounts, three items and a few jobs.

## Staging apply: guest staff and dock allocation (6 Dec 2026)

Project `nzpdleornpwpovtthebb` (assettap-staging). Applied through the Supabase API, in order: `20261229000100_guest_staff.sql` (one piece, name `guest_staff`), then `20261230000100_dock_allocation.sql` in three pieces cut at function boundaries (`dock_allocation_part1_schema`, `..._part2_actions`, `..._part3_manager_and_privileges`) because the file is too large to send in one call. Part 2 adds one extra `revoke` on `perform_asset_action` so it is never open between parts. Staging history therefore shows 4 entries where the repository has 2 files (same drift note as production).

Checked afterwards (structure only): all 13 new tables have RLS on; 37 dock/guest functions exist; no staff-door or device function is executable by `anon` or `authenticated`; manager functions are not executable by `anon`; the renamed core action function is closed to app roles. Security advisor: no new errors. Warnings are the expected "signed-in users can run manager functions" (each checks permission inside) and leaked-password protection (still open, needs the paid plan). NOT done: a behavioural run on staging (the 773 tests ran locally on PGlite and real Postgres). Production untouched.

**Update 6 Dec 2026 (owner said "go ahead" to applying the dock work to staging):** staging now also has `20261231000100` to `20261231000700` (role rules, models, controllers, telemetry and safety, stations, staff roles, setup switch), applied through the Supabase API in order. History drift to know about: the API recorded them as `dock_role_rules`, `dock_models`, `dock_controllers`, `dock_telemetry_safety`, `dock_stations`, `dock_staff_roles` and `dock_setup_required`, and there is **one extra empty history entry named `dock_telemetry_safety`** (my mistake: a placeholder statement was sent first), so the real changes sit under `dock_telemetry_safety_real`. Nothing else in staging was affected. Checked afterwards: all new manager functions are callable by signed-in managers only, controller functions by the server role only, the anonymous role by none; the switch is off for all 9 existing facilities; security advisors show only the expected notes (signed-in-callable functions that check membership inside, closed-by-design tables without policies, leaked-password protection off). Not done: a behavioural run on staging, and browser checks of the new manager pages. Production is unchanged.

**Dock manager screens browser-checked on staging (6 Dec 2026).** A throwaway facility-manager account (not an owner, so no authenticator needed) was created in the fictional organisation, the built app was run locally against staging (public key only) and `e2e/staging-dock-screens.mjs` drove a real browser through the new pages (11 steps, all passing, WCAG 2.2 AA scan clean on each page and at 390px width, no page errors). It also found two defects, both fixed in the app before this note. A direct call confirmed the collect gate refuses an unset-up phone while the switch is on. Cleaned up afterwards: the test account, its membership and grant were deleted, all test controllers revoked, the switch turned off again. Left behind on staging: five test docks named "Check dock ..." in Sunny Gardens (no phones in them) and their audit entries (the audit log cannot be edited).



## Staging apply: critical fixes (6 Dec 2026)
- Applied `20261231000900_access_payment_security` and `20261231001000_onboarding_welcome` to staging (`nzpdleornpwpovtthebb`) through the Supabase tool. Both succeeded.
- Checked afterwards:
  - 0 security-definer functions without a pinned search path;
  - 0 tables without row security;
  - the throttle and email-lookup functions are not callable by browser roles;
  - pilot organisations still work, including a pilot manager without an authenticator;
  - the advisor shows only the three known notes.
- Effects seen:
  - the two staging organisations on old `starter` trials now need payment (intended, D-051);
  - one operator account still has an `owner` membership (listed by `platform_operator_memberships()`, not removed).
- **Production order (needs owner approval):**
  1. Deploy the app from the merged branch.
  2. Apply 900, then 1000.
  3. Check that the one production organisation shows as an approved pilot.

  Applying 900 before the app deploy would send unpaid users to a payment page the old app doesn't have.

## Staging apply: new features (7 Dec 2026)
- Applied `20261231001100_shift_rules`, `001200_job_notices`, `001300_bulk_allocation`, `001400_handover`, `001500_plan_changes` to staging (`nzpdleornpwpovtthebb`) in order through the Supabase tool (recorded as `shift_rules`, `job_notices`, `bulk_allocation`, `handover`, `plan_changes`). All succeeded.
- Checked afterwards: the 13 key new functions exist; all 7 new tables have row security on; there is exactly one `perform_asset_action` and the anonymous role cannot run it; the security advisor shows only the three known notes.
- NOT done: a behavioural run on staging (the tests ran locally on PGlite and real Postgres), Stripe test-mode run, email delivery.
- **Production order (needs owner approval):** after the critical fixes (900, 1000) are live, deploy the app from the merged branch, then apply 1100 to 1500 in order. 1100 renames the old staff action function, so the app and the database should be updated together.


## Open issue: Vercel preview deployments use the PRODUCTION database (found 7 Dec 2026)
- Seen in production's Supabase logs: the `dev/new-features` preview called production, and every new function returned 404, so organisation creation failed. Checked afterwards: no organisation was created (production still has 1).
- Risk: any preview link can talk to real data. Do not use preview links until this is fixed.
- Fix (owner, in Vercel → Settings → Environment Variables, **Preview only**): `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` set to the staging project, `SUPABASE_SERVICE_ROLE_KEY` set to staging's secret key, a separate `PIN_PEPPER`, `APP_URL` set to the preview URL, Stripe empty or test keys only. Then redeploy the preview. Deferred by the owner ("later").
- **Update 7 Dec 2026 (partly fixed):** the owner added branch-scoped Preview variables for `dev/new-features` only (staging URL and keys, a separate `PIN_PEPPER`, preview `APP_URL`); the production variables were not touched. Verified from logs: a sign-in on the `dev/new-features` preview reached **staging** (06:44 UTC) and nothing reached production. **Still open:** every other branch's preview still uses the production values ("Production and Preview"); new branches need the same branch-scoped variables, or the general Preview values must be changed later.


## Stripe price settings (named after the plans, 10 Dec 2026)

Set these on the site (test-mode ids on staging). They are ids, not secrets. If the prices have been published through the owner portal, the database holds the ids and these are not needed.

| Setting | Plan and billing |
| --- | --- |
| `STRIPE_PRICE_ESSENTIAL_MONTHLY` / `STRIPE_PRICE_ESSENTIAL_ANNUAL` | Essential (internal key `starter`) |
| `STRIPE_PRICE_STANDARD_MONTHLY` / `STRIPE_PRICE_STANDARD_ANNUAL` | Standard (internal key `professional`) |
| `STRIPE_PRICE_PLUS_MONTHLY` / `STRIPE_PRICE_PLUS_ANNUAL` | Plus (internal key `business`) |

The earlier names (`STRIPE_PRICE_STARTER_*`, `_PROFESSIONAL_*`, `_BUSINESS_*`) still work, and the new name wins when both exist. After renaming rows in Vercel, redeploy. See D-089.


## Per-environment switches added by the audit remediation

- **`platform_switches.customer_delete`** (database): customer deletion is refused by the database unless this is `true`. It is `true` on staging only. Never enable it on production without the owner's approval. Enable with `update public.platform_switches set enabled = true where key = 'customer_delete'` (run as the database owner) and also set `ALLOW_CUSTOMER_DELETE=1` on the web project.
- **Legal versions:** after the lawyer approves the text, publish with `select public.legal_publish_version('terms', '<version>', '<effective date>')` and the same for `'privacy'`. Until then checkout does not ask for acceptance. Versions cannot be edited or removed.
- **Scheduled jobs:** still once a day on the free plan (finding 21). A faster cadence needs Vercel Pro cron, a GitHub Actions schedule or Supabase pg_cron calling `/api/jobs/notifications` with `CRON_SECRET`.
