# Release readiness

> **6 Dec 2026:** superseded for launch decisions by `docs/LAUNCH_READINESS.md` (three separate gates). Counts in this file are historical.


Honest status of testing and commercial readiness. Updated at the end of every milestone. "Verified" means I observed it directly (command output, database query, logs, or reading the code). Nothing here is assumed from documentation.

## 1. Test baseline (2 Dec 2026, `main` at `1b1cac1`, clean `npm ci`)

| Check | Result |
| --- | --- |
| `npm run lint` (ESLint + server-secret scan) | pass |
| `npm run typecheck` (strict) | pass |
| `npm test` (default: unit + SQL on PGlite) | 13 files passed, 1 skipped; **167 passed, 6 skipped** |
| `npm test` with `TEST_DATABASE_URL` (real Postgres 16, separate connections) | **14 files, 173 passed** |
| `npm run build` | pass |
| `npm audit` | **0 vulnerabilities** |
| Secret names in client bundle | 0 files |
| GitHub Actions on `main` (lint, typecheck, tests with `postgres:16` service, build, audit) | success |
| Production site | pages 200; `/manage` redirects to login; invalid QR shows "Label not valid" (proves server key + database function); CSP/HSTS/frame-deny/nosniff present; dynamic pages report `syd1`; DB call latency 26 ms average after region fix (was 703 ms) |
| Production database | Sydney, Postgres 17.12, healthy; 10 of 10 tables with RLS; 28 public functions, all with pinned `search_path`; anon has no table or function access; structural fingerprint identical to the tested build |
| Supabase security advisor (production) | no errors; INFO `pin_attempts` has RLS with no policy (intentional); WARN x14 manager functions are SECURITY DEFINER callable by `authenticated` (intentional, each checks membership) |
| Supabase performance advisor | INFO: 11 composite foreign keys without covering index; 4 unused indexes (irrelevant at current size) |

Coverage gaps (verified at baseline; M1.4 has since added staff-flow and public-page browser and accessibility tests in `e2e/`, run with `npm run test:e2e` and `E2E_DATABASE_URL`; manager pages and the PIN sheet screen (B-1) remain untested in a browser until staging exists): no tests for server actions or pages beyond what the database tests exercise; no Stripe, email or job tests because those features do not exist yet.

## 2. Findings register

Verification: **V** = verified by me in the code or data; **R** = reported by an independent read-only reviewer and plausible after I read the code, not yet reproduced by a failing test; **K** = already known. Severity is for a commercial launch, not the current pilot. Every item gets a failing test first when it is fixed.

### Security

| ID | Sev | Finding | Ver | Fix |
| --- | --- | --- | --- | --- |
| S-1 | High | Anyone who has photographed one asset label can submit wrong sign-ins; about 12 sources trip the 60/15-min facility cap and one source reaches 100/day, locking **all** staff sign-in until a manager unlocks | V+R | M2.2 |
| S-2 | Med | A kiosk's 5-failure limit is shared by every person at that tablet; ordinary typos at handover can lock it for 15 minutes | V+R | M2.2 |
| S-3 | Med | Single factor; guessable Employee IDs; manager unlock zeroes the daily counter, so each unlock grants a fresh 100 guesses | V+R | M2.2 |
| S-4 | Med | `create_organization_with_facility` is racy (two concurrent calls create two orgs for one user), has no quotas, and open sign-up depends on Supabase settings | V+R | M1.3, M2.3, M6.2 |
| S-5 | Low-Med | Idempotent replay returns the cached response of a *different* earlier action by the same person on the same asset; one race path does not compare the asset | V (code) | M1.3 |
| S-6 | Low | Timestamps use transaction start; after a lock wait `returned_at` can precede `checked_out_at`, surfacing a check-constraint error | R | M1.3 |
| S-7 | Low | Manager functions take a row lock before authorising (timing probe of foreign ids) | V (code) | M1.3 |
| S-8 | Low | No hash-format validation in `create_kiosk`/`enrol_kiosk`; purge deletes globally while holding one facility's lock | V (code) | M1.3 |
| S-9 | Low | `supabase/seed.sql` has no production guard (known demo login and pepper) | V | M1.3 |
| S-10 | Low | CSP allows `'unsafe-inline'`, so XSS protection is limited | K | M9 (nonce CSP) |
| S-11 | Med | ~~Immutable ledgers hold staff names~~ Fixed in repository (M2.4). Still true: `audit_log` keeps manager e-mails for accountability (retention rule due with the legal drafts, M7.5) | V+R | M2.4 / M7.5 |
| S-12 | Low | `org_id` is not foreign-keyed to the facility on `custody`, `asset_events`, `audit_log` (defence in depth) | R | M1.3 |
| S-13 | Info | `qr_token` readable by every manager (needed to print labels); `public_asset_info` still resolves retired assets | R | M2.1, M1.3 |
| S-14 | Low | A small `.xlsx` can inflate when decompressed (memory DoS by an authenticated manager) | R | M1.2 |
| S-15 | Low | `?ok=` / `?error=` text is rendered verbatim in a trusted-looking banner (phishing-style message injection; React escapes, so no XSS) | V (code) | M1.2 |
| S-16 | Med | Production `PIN_PEPPER` appeared in a chat transcript; production holds one test staff member, so rotation is cheap now | V | O-4 |
| S-17 | Low | Kiosk device cookie lives one year with no rotation | V | M2.2 |

### Bugs

| ID | Sev | Finding | Ver | Fix |
| --- | --- | --- | --- | --- |
| B-1 | Med | After "I've saved the PINs: clear this screen", uploading another file re-displays the previous batch's PINs and names (`dismissed` is reset on submit while `done` state persists) | **V** | M1.2 |
| B-2 | Med | The idempotency key survives a network error and is reused for a different action, so the screen can show "Collected" after the person tapped "Report fault" | **V** | M1.2 |
| B-3 | Med | The idle reset does not cancel in-flight requests; a late response can show a stale success to the next person | R | M1.2 |
| B-4 | Med | Focus is lost on step changes and disabled inputs; no "about to clear" warning; scrolling does not count as activity (WCAG 2.4.3 / 2.2.1 / 4.1.3 risk) | R | M1.2, M5.7 |
| B-5 | Low | Numeric `.xlsx` Employee IDs lose leading zeros silently | V | M1.2 (warning) |
| B-6 | Low | Landing page, README and original spec still say "6-digit PIN" although sign-in accepts an Employee ID | **V** | this milestone (copy), M2.2 |
| B-7 | Low | `data as never` type escape in `app/manage/staff/import/actions.ts` | V | M1.2 |
| B-8 | Med | No `error.tsx`, `global-error.tsx` or `not-found.tsx` | **V** | M1.2, M5.1 |
| B-9 | Low | Sign-up confirmation email returns to `/login` without exchanging the code, so people must log in again | R | M2.3 |
| B-10 | Med | Deactivated staff keep open custody; items stay checked out until a manager force-returns | K | M2.2 |

### Fixed in the repository by Wave A M1.3 (awaiting production apply)

S-4 (organisation-creation race and the real race reproduced on Postgres), S-5 (idempotent replay now matches action and asset), S-6 (timestamps taken after locks and never before the checkout time; storm test reproduced the original constraint errors), S-7 (authorise before locking), S-8 (hash-format validation; a bad call can no longer consume an enrolment link; purge in small non-blocking batches), S-9 (seed refuses to run unless opted in and on an empty database), S-12 (`org_id` now foreign-keyed to the facility on custody, asset_events, audit_log), T-10 (every foreign key has a covering index; asserted by a test), and retired labels no longer resolve (S-13 part). Remaining open from the register: S-1 to S-3 and S-17 (M2.2), S-11 (M2.4), S-10, S-14 to S-16, B-1 to B-10, T-1 to T-9, T-11, T-12.

### Fixed in the repository by Wave A M1.2 (awaiting merge)

B-1, B-2, B-3, B-4 (code only: no browser test yet, M1.4 adds them), B-5, B-7, B-8, S-14, S-15. Remaining open: B-6 copy follow-up in M2.2, B-9, B-10, S-1 to S-3, S-10, S-11, S-16, S-17.

### Fixed in the repository by Wave C M2.2 (credential redesign; not applied to any hosted database)

S-1 (label flooding can no longer lock anyone else out: limits are per ID, per ID on labels, per source, and there is no facility-wide lock), S-2 (a typo-prone person at a tablet is limited alone; the next person signs in; proven in the browser and by real-Postgres parallel tests with exact counts), S-3 (two parts instead of one; managers unblock one person without resetting a facility-wide daily budget; obvious PINs refused), B-6 (copy now says ID plus PIN). Still open: S-11 (staff names no longer written into the permanent record; a deactivated person can be anonymised on request with every event, time and asset kept; the append-only triggers still refuse everything else; one-off scrub of existing copies), S-17 (kiosk cookie rotation), self-service PIN change, pepper-version migration, S-16 (production pepper rotation, owner action O-4: now cheap because migrating means issuing setup codes anyway).

### Marketing website branch (draft PR #9)

Separate register in `docs/MARKETING_REVIEW.md` (MK-1 to MK-11). Blocking: MK-1, the production build fails on a strict-TypeScript error; Vercel's preview deployment and the PR's CI check both failed for it.

### Technical debt

| ID | Finding | Fix |
| --- | --- | --- |
| T-1 | `getManagerContext` assumes one facility (`limit(1)`); one organisation per user | M4.1 |
| T-2 | ~~Roles identical; no facility scope~~ Fixed in repository (M2.1: four roles, facility grants, `set_member_role`, `set_facility_grant`). Still open: invitations and removing members | M2.3 |
| T-3 | ~~Equipment list unpaginated~~ now searched and paged (M3.8). Still open: the live board, history and staff lists are unpaged; CSV exports are built in memory and capped at 10,000 rows | M5 |
| T-4 | A staff action costs four round trips (page lookup, action lookup, action, plus the hash lookup); fold the facility lookup into the database call | M2.2 |
| T-5 | ~~RLS calls a function per row~~ Fixed in repository: policies use uncorrelated `in (select …)` helpers evaluated once per statement. Not yet measured on large data | M2.1 |
| T-6 | Live board refreshes with a full `router.refresh()` every 30 s per open tab | M5.3 |
| T-7 | ~~No browser/e2e/accessibility tests in the repo~~ Staff flows and public pages done (M1.4); manager pages need staging | M1.6 |
| T-8 | ~~GitHub Actions pinned by tag; no secret scanning or CodeQL~~ Pinned by hash; CodeQL, gitleaks, dependency review added (M1.5). Not yet seen running on GitHub | verify on PR |
| T-9 | (Rules added in M1.5 so TypeScript 7 and `@types/node` 26 stop being proposed; the six open PRs still need triage) Six open Dependabot PRs (TypeScript 7 fails CI; `@types/node` 26 mismatches the Node 22 runtime; ESLint 10, `pg`, and two action bumps pass CI) | M1.5 |
| T-10 | Composite foreign keys lack covering indexes | M1.3 |
| T-11 | Production migration history uses API-generated versions, not the repo's filenames | `docs/DEPLOYMENT.md` |
| T-12 | `perform_asset_action` is one large function. Started in M3.2: hand-overs live in internal functions (`_transfer_step` and helpers); collect/return/fault are still inline | M3.2 (partial) |

## 3. Commercial readiness checklist

Legend: ✅ done and verified, ⚠️ partial or unverified, ❌ not done.

| Area | Status | Evidence / gap |
| --- | --- | --- |
| Tenant isolation (RLS, composite FKs, membership checks) | ✅ | Tests + two independent reviews found no cross-tenant path; roles still coarse (T-2) |
| Staff authentication strength | ⚠️ | M2.2 done in the repository (ID + PIN, setup codes, scoped limits; 40+ new tests); NOT applied to hosted databases; self-service PIN change and cookie rotation open |
| Manager authentication lifecycle (recovery, MFA, invites) | ❌ | M2.3 |
| Role-based permissions | ⚠️ | M2.1 done in the repository (28 tests: matrix of 11 functions × 7 people, RLS scoping, role rules, data migration); NOT applied to any hosted database; interface only hides what would be refused |
| Audit logging | ⚠️ | Append-only log exists for staff/tablet/lockout/import; roles, invites, exports not yet; contains manager emails (S-11) |
| Append-only equipment history | ✅ | Privileges + triggers; tested for every role |
| Concurrency and idempotency | ⚠️ | Strong (real-Postgres tests); two replay/timestamp edge cases open (S-5, S-6) |
| Equipment features (transfers, shifts, overdue alerts, missing, maintenance, photos, analytics) | ❌ | Phase 3 |
| Multi-facility | ❌ | Phase 4 |
| UI/UX quality and accessibility | ⚠️ | Functional and labelled; no audit, no automated checks, known focus issues (B-4) |
| Notifications / email / scheduled jobs | ❌ | Phases 3 and 7; blocked on O-7 |
| Error and uptime monitoring | ❌ | Sentry pending a fresh handoff code (O-9); uptime monitor not set up |
| Staging environment | ❌ | M1.6 (needs O-2) |
| Backups and recovery | ⚠️ | Unverified plan tier; no restore drill yet (O-3, M1.6) |
| Billing (Stripe test mode), plan limits | ❌ | Phase 6 (needs O-8) |
| Platform owner dashboard and support tooling | ❌ | Phase 6 |
| Legal drafts (privacy, terms, retention, incident response) | ⚠️ | Placeholder pages marked DRAFT; real drafts in M7.5; **require professional review** |
| Dependency and secret hygiene | ⚠️ | 0 vulnerabilities, server-only secret guard; CodeQL, gitleaks and dependency review added to CI (unproven until they run on GitHub); branch protection unverified |
| Security headers | ⚠️ | CSP/HSTS/nosniff/frame-deny present; CSP uses `'unsafe-inline'` |
| Custom domain, final QR addresses | ❌ | O-12 |
| Independent penetration test | ❌ | Recommended before first paying customer |

## 4. Gates before the first paying customer

1. M2.2 (credential redesign) and M2.1 (roles) live and independently re-reviewed.
2. Staging in use; backups confirmed; restore drill passed (record below).
3. Monitoring and alerts live; support contact real.
4. Legal documents professionally reviewed.
5. Production pepper rotated; no real data until all of the above.
6. Owner sign-off for each production deployment.

## 5. Restore drill log

| Date | Environment | Result |
| --- | --- | --- |
| _none yet_ | | |

## 6. Verification of Stages 2 to 7 (7 Dec 2026, branch `dev/stage7-owner-totals`)

| Check | Result |
| --- | --- |
| `npm test` with a real Postgres 16 (`TEST_DATABASE_URL`) | 109 files, **1,379 passed, 0 skipped** (includes the concurrency suites) |
| `npm run test:e2e` (browser + accessibility, real Postgres) | **128 passed, 4 skipped**; server log clean after fixing a test-harness flaw (functions with no arguments) |
| `e2e/staging-stage7.mjs` against the live staging site (fictional owner, two facilities) | **All passed**: add a recurring task, quarantine an item, maintenance page, operations report and CSV, all-facilities report; axe (WCAG 2 A/AA) clean on every page |
| Typecheck, lint, build, migration lint, secret scan, `npm audit --omit=dev` | Clean; 0 known vulnerabilities |
| Staging database structure | No table without row-level security; no `SECURITY DEFINER` function without a pinned search path; no function executable by the anonymous role; no app role can write a ledger table. Security advisor shows only the known notes (closed tables with no policies, signed-in-callable manager functions, leaked-password protection off) |
| Found by the staging click-through and fixed | The recurring-task form failed for a facility with no shifts (the shift field was required but not shown); the error message did not say which field was wrong; "0%" shown when no task was due |
| Known, not fixed (pre-existing) | The orange "Fault reported" notice cards cover the top of a phone screen until dismissed (job notices component) |
| Not covered | Staff and kiosk pages for tasks on staging (need the staging service key), real e-mail delivery, Stripe, a Vercel preview of the production site |
