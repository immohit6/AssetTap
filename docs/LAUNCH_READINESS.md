# Launch readiness register

> **8 Dec 2026: the consolidated register is now `docs/FINAL_OWNER_ACTIONS.md`; readiness classes are in `docs/FINAL_DEVELOPMENT_REPORT.md`.** This file is kept as history.


**Single authoritative launch checklist.** If another document disagrees, this one wins for launch status; `PROGRESS.md` stays the engineering log. Opened 6 Dec 2026 under the owner's "Final Commercial Launch Readiness Programme" (feature freeze in force).

**Status words (strict):** Not started, In progress, Implemented (code exists, no test evidence), Locally tested (automated tests on a local emulated or local real Postgres), Staging verified (checked on the hosted staging project), Production verified (checked on production), Blocked. Passing automated tests never means "production-ready". **Nothing in this register is Production verified**, because production is still on the first five migrations and has had none of this code.

**Update 7 Dec: the 7-feature brief (D-052, branch `dev/new-features`) is Locally tested and its migrations 1100 to 1500 are on staging (structure checked, no behavioural staging run). Handover dashboard, plan changes and owner emails are NOT staging verified in a browser; Stripe test-mode and email delivery are Blocked on owner-supplied keys/provider. Full suite 962 passed with real Postgres; Playwright 128 passed, 4 skipped.**

**Update 6 Dec: owner confirmed the random-phone rule and chose `/platform`; hosted CI on `083f998` was green (checks, CodeQL, secrets, dependency review).**

**Baseline re-checked 6 Dec 2026** (not carried over from earlier reports): `main` = `1b1cac1`; `dev/commercial-programme` ahead of `main` by 76 commits; website branch `codex/public-website` = `6a152c5` (30 files; PR #11 draft); PR #10 and #11 draft, neither merged; `main` has no branch protection (GitHub API read). Local results at the last full run (this branch, real Postgres 16, local): lint 0 errors (1 warning), typecheck clean, `npm test` with real-Postgres suite **843 passed**, e2e **105 passed**, build passed, migration lint passed, upgrade rehearsal **56 of 56** checks. Hosted CI on the previous head (`bf21991`): CodeQL, secrets, checks, dependency review succeeded; CI on the newest head is pending a push result.

Columns: **Owner** is who acts (C = Claude, O = owner, G = ChatGPT website workstream). **Approval** = needs the owner's explicit approval before the step.

## A. Existing workflows (Phase A)

| ID | Pri | Item | Status | Owner | Depends | Evidence (implementation / testing) | Risks | Approval |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A-01 | P0 | Staff registration, PIN, setup codes | Staging verified | C | mig 5 | `lib/staff-service.ts`; `tests/db/credentials.test.ts`; staging attack script (3 Dec) | Production holds 1 test staff member who becomes "legacy" on upgrade | Production apply |
| A-02 | P0 | Professional designation + acting responsibility (compulsory end, max 90 days) | Staging verified | C | mig 30-31, 600, 700 | `app/manage/equipment/hardware`; dock tests 112 pass; browser check on staging 6 Dec | Acting-role wording is the pilot's call | No |
| A-03 | P1 | Bulk staff import incl. roles | Staging verified (roles import browser-checked only through the preview screens) | C | A-02 | `tests/db/dock.test.ts` import tests; `lib/staff-roles-import.ts` | Real CSVs from a customer not yet tried | No |
| A-04 | P0 | Guest and agency staff | Locally tested | C | mig 29 | `tests/db/guests.test.ts`, real-Postgres guest races | Not browser-checked on staging; agency expiry email not wired (F-06) | No |
| A-05 | P0 | Equipment registration, bulk import, QR labels | Staging verified (manager pages, 3 Dec) | C | none | `app/manage/assets`; e2e | Label printing on real printers/paper not tried | No |
| A-06 | P0 | Collect and return, idempotent, race-safe | Staging verified (attack script) + Locally tested (real Postgres concurrency) | C | none | `tests/db/concurrency.pg.test.ts` | Sign-in over poor Wi-Fi not tested on devices | No |
| A-07 | P1 | Transfers / hand-overs | Locally tested | C | mig 8 | `tests/db/transfers.test.ts` + concurrency | Not browser-checked on staging | No |
| A-08 | P1 | Faults, maintenance, inspections | Staging verified (inspections) / Locally tested (faults) | C | mig 12 | `tests/db/maintenance.test.ts` | | No |
| A-09 | P0 | Missing equipment and recovery | Locally tested | C | mig 9 | `tests/db/missing.test.ts`, auto-missing race test | Auto-missing days default must be agreed with pilot | No |
| A-10 | P1 | Shift-based return deadlines | Locally tested | C | mig 7 | `tests/db/shifts.test.ts` incl. DST cases | Facility shift patterns vary | No |
| A-11 | P1 | Shift Readiness, Smart Exit | Locally tested | C | dock | `tests/db/dock.test.ts`; Smart Exit **meaning still undecided by owner** (see OWNER_ACTIONS) | Smart Exit wording | Yes (meaning) |
| A-12 | P1 | Multi-facility, facility grants | Staging verified | C | mig 13 | cross-facility tests; staging browser (3 Dec) | | No |
| A-13 | P1 | History, reports, dashboards | Staging verified (manager pages, no axe violations) | C | none | `e2e/staging-*.mjs` | | No |
| A-14 | P1 | NFC badge sign-in | Locally tested | C | mig 26 | `tests/db/badges.test.ts` | Needs real NFC phones/tags, Chrome Android only; not tested on a device | No |
| A-15 | P0 | Owner / org admin / operator administration | Staging verified | C | mig 4, 18, 25 | `e2e/staging-roles.mjs` (5 roles) | `/admin` (website branch) vs `/platform` conflict, see E-03 | Yes (which survives) |
| A-16 | P0 | Subscription entitlements (plan limits) | Staging verified (DB) | C | mig 17, 27 | `tests/db/entitlements.test.ts`, concurrent asset creation test | UI states for restricted accounts not browser-checked | No |
| A-17 | P2 | Incomplete / misleading UI controls | In progress | C | | Known: equipment page shows "Not managed (anyone may collect)" even when the set-up switch is on (cosmetic). Full UI sweep not yet done | Misleading wording | No |

## B. Security (Phase B) - detail in `SECURITY_REVIEW.md`

| ID | Pri | Item | Status | Owner | Evidence | Risks | Approval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B-01 | P0 | Dock finding 1: secured dock stays secured (revoke/offline/replace) | Staging verified (migration applied, structure checked; behaviour proven by local tests) | C | mig 800; 4 DB tests + real-Postgres race test | Existing docks that never had a controller remain "record only" by design | Production apply |
| B-02 | P0 | Finding 2: random phones only for current PCA capacity | Staging verified (as B-01) | C | `_staff_random_eligible`; 1 DB test | Rule for "acting up" is my reading of the brief; needs owner confirmation | Yes (rule) |
| B-03 | P0 | Findings 3-4: no mixed handset types; DECT/Android separate in app and DB | Staging verified (as B-01) | C | DB trigger + UI filter; DB test + concurrency test | Existing mixed generic docks (if any) are not rewritten | No |
| B-04 | P0 | Finding 5: QR never gives custody of secured phones | Locally tested | C | collect by QR, short code, asset id refused; handover from dock refused | Hardware-neutral only: no real hardware exists | No |
| B-05 | P0 | Finding 6: uncertain states block allocation until reconciled | Locally tested (existing tests, re-read, not duplicated) | C | dock tests "expired reservation after authorised unlock", "needs_reconciliation" | | No |
| B-06 | P0 | Finding 7: return needs presence, identity, closed door, relock | Locally tested (existing tests) | C | dock test "return needs identity, presence, door closed and relocked" | | No |
| B-07 | P0 | Finding 8: controller credentials, counters, single-use commands | Locally tested (DB) + real-Postgres race tests | C | 20-way same-counter test, registration race, revoke race | Secret handling inside a real controller is out of scope | No |
| B-08 | P0 | Tenant isolation, RLS, function privileges | Staging verified (attack script 187 checks, 3 Dec) | C | `tests/db/rls.test.ts`; `scripts/` attack script | Attack script not re-run on staging since 6 Dec migrations | No |
| B-09 | P0 | Independent security review | Not started | O | n/a | Required before Gate 3 | Yes |
| B-10 | P1 | Support-access design (least privilege, audited) | In progress | C | See SECURITY_REVIEW section 4 | Needs owner decision | Yes |
| B-11 | P1 | Dependency audit | Locally tested | C | CI runs `npm audit --audit-level=high` | Re-run needed for this head | No |
| B-12 | P0 | Production `PIN_PEPPER` rotation, exposed secrets | Blocked (owner) | O | `docs/DEPLOYMENT.md` | Must precede any real customer | Yes |

## C-D. Onboarding and billing

| ID | Pri | Item | Status | Owner | Evidence | Risks | Approval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C-01 | P0 | Signup to paid activation (no free trial since D-051; nothing works until the first payment) | Locally tested (DB), migration on staging | C | `tests/db/activation.test.ts`, `customer-journey.test.ts` | Browser run of the full journey on staging not done; email verification depends on Supabase Auth email (F-01) | No |
| C-02 | P1 | Desktop / tablet / mobile checks of onboarding | Not started | C | | | No |
| D-01 | P0 | Single canonical plan catalogue | Staging verified (DB, public function) | C | `plans` table; catalogue API; website branch tests it | Prices still **proposed**, not approved | Yes (prices, GST) |
| D-02 | P0 | Stripe test-mode Checkout, Portal, webhooks | Locally tested (signature, replay, out-of-order) / **not run against real Stripe test mode** | C | `tests/db/billing.test.ts`, webhook unit tests | Needs owner's Stripe test account | Yes (account) |
| D-03 | P0 | Returns/recovery survive lapsed subscription | Locally tested | C | billing/entitlement tests ("returns always work") | | No |
| D-10 | P0 | Critical fixes D-051 (roles, private operator portal, payment before access, optional MFA with recovery, welcome checklist) | Staging applied, DB-verified; browser MFA flows on staging not run | C | `tests/db/critical-fixes.test.ts`, `docs/DEPLOYMENT.md` | Email provider not connected (F-01); setup-fee amount not approved | Yes (production apply) |
| D-04 | P1 | GST treatment and consent | Not started | O | | Owner/accountant decision | Yes |

Known unfinished billing items (from `PROGRESS.md`, not built): D-05 reconciliation job; D-06 facility-quantity update when a facility is added after purchase; D-07 terms/GST consent screen at checkout; D-08 operator screens for the new pilot/override controls; D-09 billing emails. All **Not started**, P1, owner approval needed only for D-07 wording. Whether these fit inside the feature freeze is your call: the brief lists them as "complete or verify", so they are treated as in scope.

## E-K. Website, email, infrastructure, legal, testing, release, pilot

| ID | Pri | Item | Status | Owner | Evidence | Risks | Approval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E-01 | P0 | Combined website + app release candidate | In progress: `integration/rc1` (pushed) built; locally tested only (852 tests, 105 e2e); no hosted preview or claims audit yet | C/G | Dry-run merge shows 4 conflicting files (see `LAUNCH_BLOCKERS.md`, website integration analysis) | No merge without approval | Yes (integration branch) |
| E-02 | P0 | Website does not advertise physical docks as available | Not started (website branch not audited line by line for this) | G | | | No |
| E-03 | P0 | `/admin` (website) vs `/platform` (app) reconciled | Implemented on `integration/rc1` (owner chose `/platform`; `/admin` removed there only) | O | website branch adds its own migration `20261203000100_platform_admin.sql` that collides in name with the app's `20261203000100_integrity_patch.sql` | Duplicate migration version breaks ordering | Yes |
| F-01 | P0 | Auth emails (verify, recovery, invite) | Blocked (owner: provider/SMTP) | O | Supabase built-in sender is heavily rate-limited | Cannot onboard customers without it | Yes (paid service) |
| F-02 | P1 | App notification emails (now 8 kinds incl. warranty and safety-fault, personal opt-outs, owner wording; was 6: overdue to manager/owner, fault, maintenance due, auto-missing, guest access ended) | Locally tested; sender **not connected to any provider** | O | `lib/notifications/*`, tests/db/notifications.test.ts | Trial expiry, subscription confirmation, failed payment, cancellation, onboarding, missing (manual) and invitation emails are **not implemented** | Yes |
| F-03 | P1 | Scheduler | Implemented | O | `vercel.json`: one run daily at 19:00 UTC | Alerts are daily at best; do not promise prompt alerts. Hobby plan cannot run more often | Yes (plan) |
| G-01 | P0 | Supabase production plan, backups, restore drill | Blocked (owner) | O | Production is on the free plan: no backups. Restore drill only done on a local database | | Yes |
| G-02 | P0 | GitHub protection, secret scanning, Dependabot | Blocked (owner) | O | API read 6 Dec: `main` unprotected | | Yes |
| G-03 | P1 | Monitoring, uptime, job-failure alerts | Not started | O | None configured that I have seen | | Yes |
| G-04 | P1 | Vercel plan, domain, env vars | Not inspected | O | Not inspected in this programme | | Yes |
| H-01 | P1 | Legal drafts for professional review | In progress | C | `docs/LEGAL_DRAFTS.md` exists (terms/privacy only); the other documents are not drafted | Not legal advice | No |
| I-01 | P0 | Two-organisation hosted acceptance run | Not started | C | See `STAGING_ACCEPTANCE_TESTS.md` | | No |
| J-01 | P0 | Production upgrade plan | In progress | C | `PRODUCTION_RELEASE_PLAN.md`, runbook | Not yet re-rehearsed with migration 800 on hosted | Production apply |
| K-01 | P1 | Pilot onboarding kit | In progress | C | `PILOT_ONBOARDING_GUIDE.md` | Spreadsheet templates are the import pages' own | No |

## Gates (kept separate)

- **Gate 1, demonstration ready: CONDITIONALLY YES.** Fictional-data staging exists with the manager screens browser-checked. Conditions: marketing claims audited against reality (E-02 not yet done), no real customer data, no live payments (none enabled). Demonstrate on staging, not production.
- **Gate 2, controlled pilot ready: NO.** Open: B-09, B-12, G-01, G-02, F-01, E-01, I-01, J-01, production migration approval and smoke tests, legal review, monitoring.
- **Gate 3, public launch ready: NO.** All of Gate 2 plus real Stripe test-mode verification, approved prices and GST, transactional email, offboarding, independent security assurance and a completed pilot.
