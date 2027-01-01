# Backend completion report (commercial launch completion programme)

Status date: 9 Dec 2026. Integration branch: `dev/final-programme`. Written by the backend engineer. This report separates what was **verified with real command output**, what was **verified only in a laboratory or stand-in**, and what is **not done and why**. No result here is independent security certification, a live payment, or proof of production capacity.

## 1. Baseline and reconciliation

- `dev/final-programme` is 209 commits ahead of `main` and `main` has one commit it lacks: the squash of the design agent's frontend PR 31 (`98ca110`, 19 files, all frontend).
- A trial merge of `main` into the branch conflicts in **14 files, all design files** (`app/page.tsx`, `app/login/page.tsx`, `app/manage/layout.tsx`, `app/manage/page.tsx`, `app/signup/page.tsx`, `app/a/[token]/page.tsx`, `app/kiosk/*`, `components/AssetFlow.tsx`, `AuthForm.tsx`, `CredentialEntry.tsx`, `KioskFlow.tsx`, `StaffPresentation.tsx`) plus `docs/BUILD_LOG.md`. `main` contains **no backend changes**, so nothing backend is at risk. I did not resolve design files; the request to confirm and the proposed resolution are in `docs/TEAM_HANDOFF.md`.
- Earlier-identified problems checked against the code: shift configuration was unfinished (fixed below); the public catalogue contract defects were real (fixed below); the pricing page and activation card defects are presentation issues handed to design.

## 2. P0: shift timing and equipment return logic (done, verified)

What existed already and was reused: shifts table, overlap rules (at most two shifts, at most two hours), choice of shift during a handover, double shifts, overnight and daylight-saving handling, audited deadline extension (`extend_due`), per-facility timezone and grace.

What was missing and is now done (`20270111000100_shift_policy.sql`):

| Requirement | Result |
| --- | --- |
| End-of-shift is the default for new facilities | Facilities created by sign-up, "add a facility" or operator client creation start on end-of-shift with AM 07:00-15:15, PM 15:00-23:15, Night 23:00-07:15 (all editable), grace 0 |
| Early collection, default 15 minutes | New column `early_collect_minutes` (0 to 60). A person may collect up to that long before a shift starts and be assigned it; it is also offered as a choice during the overlap. Shifts further ahead are ignored |
| No silent fixed-hours fallback | New column `out_of_shift_policy`: `block` (collection refused with a plain message, nothing recorded) or `fixed_hours` (explicit exception chosen by a manager, audited). New facilities use `block`; every existing end-of-shift facility is set to `fixed_hours` so nothing changes for them |
| Duration not mandatory with shift rules | `set_facility_rules` accepts a blank number of hours with end-of-shift (keeps the saved value). Fixed-hours facilities still need it |
| Authorised changes with audit | `set_facility_shift_policy` (manager permission `manage_shifts`, audited as `facility_rules_changed`) |
| Existing configurations and active deadlines preserved | Verified on a copy of production's state (rehearsal) and on the live staging database: 14 of 14 existing facilities unchanged |
| Same deadline everywhere | The deadline is computed once at collection and stored on the custody row; the live board, kiosk, overdue alerts, reports and history all read that stored value (the fixed-hours expression is used only for legacy rows with no stored deadline). Test: a collection gets the shift end, and the overdue status flips exactly after the grace |

Tests: `tests/db/shift-policy.test.ts` (new, 15), existing shift, handover, dock and facility suites. The only existing expectations changed were tests of the old default (`facilities.test.ts`) and the test helper, which keeps its fixtures on fixed hours. Full suite: **137 files passed, 1,578 tests passed, 28 skipped** (the skipped tests need the real-Postgres or browser environments).

Not done: the manager settings screen and the staff shift-choice screen are design work (hand-off entries written). A staff-facing "ask a manager to start a shift" flow does not exist; the plain refusal message is what staff see.

## 3. P0: commercial catalogue and pricing synchronisation (done, verified)

`20270111000200_catalogue_contract.sql`, `lib/billing/public-catalogue.ts`, `app/api/plans/route.ts`, `docs/CATALOGUE_CONTRACT.md`.

| Previously identified problem | Result |
| --- | --- |
| Plan order overridden by the website | The database returns `display_order`; the validator keeps it. (The older copy in the pricing folder still re-sorts: design to adopt the new validator) |
| Exactly three plans required | One to three self-service plans accepted (starter, professional, business). Unknown or private keys, duplicates, drafts and mixed tax are rejected. No new plan types |
| Unlimited limits | `active_assets_per_facility` may be null with `assets_unlimited`; they must agree. Helper functions label and compare unlimited |
| Setup fee missing from the public contract | `setup_fee_cents` is part of the contract and of the validator |
| Published prices not appearing promptly | The API applies due scheduled versions itself and caches for at most 10 seconds (previously 60 seconds plus 5 minutes stale, and scheduled prices waited for the daily job) |
| Draft, scheduled and published confusion | Only plans with a published version are listed; the portal preview and the public catalogue now use one projection (`_plan_catalogue_entry`) so they cannot disagree |
| Private or archived plans | Archived plans are no longer listed (they were, if still marked public); pilot, enterprise and custom plans never are |
| Stripe price mapping | The API reports `billing_available` per plan (Stripe prices exist for the published version, including a setup-fee price when there is a fee). Checkout still resolves the price on the server |

Existing customers keep their stamped version (existing tests). Verified on staging: the public catalogue returns the three plans in order with the published prices (A$9.90, A$19.90, A$39.90 a month) and these equal the Stripe **test-mode** prices read through the Stripe API (990, 1,990, 3,990 monthly; 9,900, 19,900, 39,900 annual). Tests: `tests/db/catalogue-contract.test.ts` (9), `tests/unit/catalogue-contract.test.ts` (7), `commercial-consistency.test.ts`, `plan-builder.test.ts`.

Not verified: the amount actually charged on a real checkout (needs item 4).

## 4. P0: Stripe test-mode acceptance (NOT complete)

What I could verify (read-only, through the sandbox's Stripe connection): the connected Stripe account is in **test mode**; its prices for plan version 1 equal the database; no live key is involved.

What blocks completion, with evidence:
1. **The account has one webhook endpoint and it points at an old preview address** (`assettap-git-dev-new-features-...vercel.app`), not at the staging site. Events from a payment would not reach staging. (Owner action N-01 in `FINAL_OWNER_ACTIONS.md`.)
2. **The draft prices (version 2) have no Stripe prices yet.** The portal creates them when the draft is prepared for publishing; the owner has not approved the prices (B-01 to B-03).
3. A stray A$29 monthly price tagged "starter version 0" exists in the Stripe test account and matches no plan (N-02).
4. I cannot complete a hosted checkout from this sandbox (the checkout and preview hosts are not reachable).

Not yet verified, and not claimed: registration and activation by payment confirmation, monthly and annual subscription, setup fee, discount codes, upgrade and downgrade, renewal, cancellation, failed payment and grace, suspension, duplicate and delayed webhooks, reconciliation against real objects. These all passed against the repository's Stripe stand-in (`tests/unit/billing-*.test.ts`, `tests/db/billing*.test.ts`) and that is **laboratory evidence only**. Equipment returns and safety recovery keep working for restricted accounts (existing tests).

Next, once N-01 is done: create a throwaway organisation on staging, run the paid journey with Stripe's test card, then the failed-payment card, then cancel, and read each result back from the database and `/platform/billing-health`.

## 5. P0: transactional email (NOT started: blocked on the owner)

The owner has not chosen a provider or domain (M-05, M-06, I-07). The existing e-mail abstraction and the notification outbox (retries, templates, preferences, per-event wording) are tested against a stand-in; nothing has been delivered to a real mailbox. Supabase authentication e-mail (confirmation, reset, invitation) is a separate sender with its own low rate limits; operational notifications (overdue, fault, inspection, plan change) go through the AssetTap outbox once a provider is connected. Required from the owner: provider account, verified sending domain with SPF, DKIM and DMARC records, and an API key through the secure form. SMS stays deferred.

## 6. Security (reviewed, partly verified)

Verified this period: security advisors on staging show only the known notes (leaked-password protection off; intended security-definer exposure; one intentionally policy-less table). All 14 existing facilities unchanged by the new migrations; new functions have exactly the intended grants (manager function to `authenticated`; helpers to nobody; staff wrapper to nobody). The privilege-catalogue test (every public function's grants) passes. Cross-tenant, role-separation, append-only ledger, rate-limit and emergency-control suites pass in the 1,578.

Not re-verified here: session revocation and MFA on the hosted site (needs the owner's login), cookie attributes on hosted domains, private evidence storage on hosted storage, QR and kiosk security under real devices. Residual impersonation risk for staff sign-in (Employee ID plus PIN, optional badge) is unchanged from `docs/CYBERSECURITY_REPORT.md` and relies on lock-outs, rate limits and audit rather than a second factor. Owner actions: rotate the production PIN pepper (S-01), leaked-password protection (S-02, paid plan), branch protection (S-03), independent penetration test (S-05).

## 7. Infrastructure and reliability

- **Staging runs the release candidate?** The owner changed the Production Branch of the staging project to `dev/final-programme`; I cannot read Vercel from here. The staging **database** is on the new migrations (the two new migrations were applied on 9 Dec and checked).
- **Migration history:** staging has one extra harmless entry from an earlier stray `select 1` migration. Documented, not rewritten.
- **Production upgrade:** rehearsal on real Postgres from production's exact state: **97 of 97 checks pass over 74 pending migrations**, including the new "existing facilities keep their behaviour" checks (`scripts/rehearse-upgrade.mjs`). Not run against a hosted copy (needs the paid plan; I-01, I-03, I-08).
- **Performance (laboratory):** collection and return p95 0.8 s at 500 simultaneous users, 1.7 to 2.0 s at 1,000, 0 failures, 0 duplicate allocations, one winner when 1,000 race for one item (`docs/PERFORMANCE_REPORT.md`). Realistic Australian workload on staging or production hardware: **not measured**.
- **Objectives versus measurements:** the 1 s p95 objective is met in the lab up to 500 users, not at 1,000. RTO four hours and RPO one hour are **objectives**, not measured (no paid backups or point-in-time recovery). 99.9% availability is an objective with no monitoring evidence yet (uptime and error monitoring are owner actions I-10, I-11).
- Connection pooling, background-job frequency (daily on the current plan), monitoring, backup procedures: documented in `DEPLOYMENT.md`, `DISASTER_RECOVERY_PLAN.md`, `SYSTEM_HEALTH_GUIDE.md`; none can be proven without the paid plan.

## 8. Integrated signed-in acceptance

Done: a read-only signed-in audit of **36 manager pages** on the staging database using a throwaway owner (deleted afterwards): 36 of 36 loaded without errors, 0 accessibility violations, 3 pages scrolled sideways on a phone (design has since fixed them; re-check pending). Data was the fictional demo organisation.

Not done: action-level acceptance for each role (platform owner, facility administrator, restricted manager, staff, guest, kiosk, new customer). The database-level journeys for all of them exist and pass (`customer-journey`, `aged-care-simulation`, `failure-recovery`, `guest`, `dock`, `commercial-consistency` suites), but hosted browser journeys with real clicks need staging logins per role and the staff PIN pepper, and the new customer journey needs Stripe (section 4). Tests that need physical devices, human participants or external services: `docs/PHYSICAL_DEVICE_TEST_CHECKLIST.md`, `docs/HUMAN_USABILITY_TEST_PLAN.md`, e-mail delivery, real payment.

## 9. Evidence summary

| Check | Result (9 Dec 2026) |
| --- | --- |
| `npm run typecheck`, `npm run lint` | pass (2 pre-existing warnings) |
| `npx vitest run` | 137 files passed, 1,578 tests passed, 28 skipped |
| `node scripts/migration-lint.mjs` | pass |
| `scripts/rehearse-upgrade.mjs` | 97 of 97 |
| Load test (lab) | see section 7 |
| Staging database | both new migrations applied and checked |
| Production | **untouched** |

## 10. Remaining work, by owner

See `docs/FINAL_OWNER_ACTIONS.md` (updated 9 Dec) and `docs/TEAM_HANDOFF.md`. Immediate: owner N-01 (Stripe webhook to staging), B-01 to B-03 (price approval), M-05 to M-06 (e-mail provider and domain). Design: five hand-off items. Backend, after those: run the Stripe journey, send the real e-mails, re-run the signed-in audit with limited-role logins, and prepare the release-candidate tag.
