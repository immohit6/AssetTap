# Final Development Completion Programme: tracking document

Opened 8 Dec 2026 on branch `dev/final-programme` (created from `dev/plan-gating` at `6bf30e1`). This is the tracker for the six-stage programme. It sits under `CLAUDE.md` and the owner's latest instruction; `docs/LAUNCH_READINESS.md` stays the launch-status register and is updated at each checkpoint.

**Status words:** Not started, In progress, Implemented, Locally tested, Staging verified, Blocked, Deferred. **Production verified is tracked separately and nothing here is production verified.**

## Phase Zero: baseline (verified 8 Dec 2026, not copied from older documents)

| Item | Finding |
| --- | --- |
| Starting commit | `6bf30e1a9c8d` (tip of `dev/plan-gating`); checkpoint branch `checkpoint/2026-12-08-baseline` points at it |
| Working branch | `dev/final-programme` (all six stages commit here; draft PR only; never merged into `main`) |
| `main` | `1b1cac1` (pilot MVP + navigation speed-up). Production runs this. The integration stack is 165 commits ahead |
| Integration stack | `main` ← `integration/rc1` (118 ahead) ← 14 stacked draft PRs #16 to #29 (`dev/stage2-plan-builder` through `dev/plan-gating`); `dev/plan-gating` is 47 commits ahead of `integration/rc1`. Merge order is the PR order |
| Website | `codex/public-website` (PR #11, draft, 13 commits ahead of `main`, branched from `main`, **not** in the stack) and `feat/marketing-website` (PR #9, 2 commits). It adds `app/(marketing)`, an `/admin` owner console and `lib/platform-owner.ts`, and its own migration `20261203000100_platform_admin.sql`. This conflicts with the stack's `/platform` console and platform-admin tables. Resolution is Stage 5 |
| Closed superseded PRs | #12 (pricing preview), #13 to #15 (merged into `integration/rc1` through other routes) |
| Dependabot PRs | #2 to #7, open against `main`; #6 (TypeScript 7) and #7 (`@types/node` 26) conflict with the pinned toolchain in `CLAUDE.md`. Not touched |
| Migrations | 70 files on this branch, all in strictly increasing order, no duplicate version prefixes, `node scripts/migration-lint.mjs` passes. Staging (`nzpdleornpwpovtthebb`) has them through `20270108000200`. Production has none of the stack |
| Tests at baseline | `npm test`: 110 files passed, 1 skipped; 1369 tests passed, 28 skipped (the skips are the real-Postgres suites that need `TEST_DATABASE_URL`, plus a few conditional ones). Typecheck, lint, build, migration check pass |
| Hosted CI on `6bf30e1` | checks, secrets, CodeQL, dependency-review: all success |
| Staging web site | `assettap-staging.vercel.app` still serves `dev/stage7-owner-totals`; `dev/plan-gating` / `dev/final-programme` code is only browser-checked locally against the staging database |
| Open owner decisions | Final prices and GST treatment; Smart Exit meaning; acting-role rule confirmation; support-access design (B-10); break-glass detail access; email provider and sending domain; which of `/admin` or `/platform` survives (owner chose `/platform` on 6 Dec) |
| Production restrictions | Stay in force (see the programme's mandatory rules): no merge to `main`, no production deploy, migration, data change, env change or live Stripe |

## Honest inventory of what exists (grep and file inspection, 8 Dec)

* **Notifications:** outbox table, `sweep_alerts`, `task_sweep`, per-user `notification_prefs` limited by a database check to `overdue`, `fault`, `maintenance` (the Settings page toggles those three). `_alert_recipients` is already called with `handover` and `task` kinds, but those cannot be switched off because the preference table rejects them. Platform-wide wording templates exist (`platform_notification_templates`, five kinds). No in-app notification centre, no SMS code, no delivery provider connected (daily cron only).
* **Warranty:** `set_asset_warranty`, expiry shown on maintenance page, alert wiring from Stage 6 part 2. To verify: 30-day default and dedupe.
* **Faults:** categories (`/platform/fault-categories`), fault reporting, quarantine and approved return (Stage 6). To verify: staff severity and safety-concern choice on the staff screens.
* **Tasks:** schedules, staff claim and complete, alerts (Stage 5). The manager tasks page lists them; a completion-history view with filters is not yet verified.
* **Reports:** operations report and all-facilities report with CSV (Stage 7). No PDF export, no chart code, filters are date range only.
* **Platform console:** `/platform` has pricing, plans, features, grants, plan changes, templates, customers, revenue, admins, MFA recovery, fault categories, email wording. Pilot management exists in the database (19 migrations mention pilots); the console screens for the pilot lifecycle need inspecting.
* **Billing:** `lib/billing/*` (checkout, webhook, catalogue, plan change, readiness), plan versions, setup fee, promotions. Stripe is test-key only and not live-verified.

## Stage 1: complete existing functionality

| ID | Pri | Requirement | Existing status (verified) | Required work | Acceptance | Status | Commit | Owner approval |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1 | P1 | Personal notification preferences for all ten alert kinds | Partial: 3 kinds toggle; handover/task cannot be switched off; no missing, inspection, quarantine, warranty kinds | New migration widening the allowed kinds and a Settings screen listing every kind with a "mandatory" marker; facility rules and mandatory notices cannot be bypassed | DB tests: each kind switchable; a switched-off kind sends no row; mandatory kinds ignore preferences; dedupe unchanged | Locally tested (8 DB tests); migration `20270109000100` on staging with privileges checked; Settings screen not yet browser-checked | this commit | No |
| 1.2 | P1 | Custom templates for task reminder, missed, escalation, quarantine, warranty; preview without sending | Partial: five kinds only | Extend template kinds and placeholders, preview screen | Unsafe placeholders and links rejected; preview sends nothing | Not started | | No |
| 1.3 | P1 | Warranty expiry management | Verified: date and screen existed, **no reminder existed** | Added `warranty_sweep` (30 days ahead in the facility's time zone, once per item and date and person, daily cron, retired items and alerts-off facilities skipped), warranty email, preference switch | Reminder once per item per window; item status unchanged | Locally tested (4 DB tests, 2 unit tests); migration on staging; email still not delivered (no provider) | this commit | No |
| 1.4 | P1 | Staff fault reporting: category, minor/major, safety concern | To verify | Check staff screens; add missing choices; safety workflow doc | Staff cannot approve return; works on phone, tablet, kiosk | Not started | | No |
| 1.5 | P1 | Manager task completion history | Partial | Review screen with filters; no ranking | Facility-scoped; no cross-facility individuals | Not started | | Only if visibility expands |
| 1.6 | P2 | Report filters, charts, CSV, PDF | CSV and date range exist | Filters, simple charts, PDF without a new heavy dependency if possible | Same permissions as the page; caps on ranges | Not started | | New dependency would need a decision-log entry |
| 1.7 | P1 | Navigation, banners, empty/error states | Known mobile fault-banner obstruction | Fix and sweep | axe clean, mobile screenshots | Not started | | No |

## Stage 2: platform owner control

| ID | Pri | Requirement | Existing status | Required work | Status |
| --- | --- | --- | --- | --- | --- |
| 2.1 | P0 | Platform operator security (separate auth, MFA, DB enforcement) | Staging verified for 5 roles on `rc1`; new pages use `requirePlatform` and database checks | Re-test on this head; direct-URL and escalation tests | In progress (existing) |
| 2.2 | P1 | Owner commercial dashboard | `/platform` home and `/platform/revenue` exist | Inspect against the list; fill gaps with real data only | Not started |
| 2.3 | P0 | Pricing and plan management | Plan builder, versions, setup fee, promotions, public catalogue | Verify each listed ability; archive safety | Not started |
| 2.4 | P1 | Feature catalogue | Done in Stage 2 (keys, states, dependencies, audit) | Verify public description and config fields | Not started |
| 2.5 | P1 | Release manager (states, plan, org and facility overrides, pilot, grants, emergency disable) | States, plan features, facility grants exist; org-level override and emergency disable not found | Add if missing | Not started |
| 2.6 | P0 | Deterministic entitlement model plus tests | `_facility_has_feature` documented in D-074 | Write the order of evaluation; conflict tests | Not started |
| 2.7 | P1 | Pilot console | To inspect | Complete | Not started |
| 2.8 | P1 | Customer management (support notes, suspend, offboard) | Suspend and offboarding functions exist; support notes not found | Complete; no impersonation | Not started |
| 2.9 | P0 | Owner audit history, searchable | `platform_audit_log` exists | Previous and new values, search view | Not started |

## Stage 3: billing; Stage 4: notifications; Stage 5: integration; Stage 6: verification

Same table form will be filled in as each stage starts, after inspecting that area (billing: `lib/billing`, `docs/BILLING_ARCHITECTURE.md`; notifications: `lib/notifications`, outbox; integration: the website branches above). Out of scope and deferred: docking hardware, native apps, AI analytics, payroll, clinical records, medication, resident surveillance, unrestricted impersonation.

## Four readiness classes (separate evidence)

1. **Development complete:** not yet.
2. **Demonstration ready:** staging works for the stacked features; website not yet integrated.
3. **Controlled pilot ready:** blocked on owner actions (see `docs/OWNER_ACTIONS.md`).
4. **Commercial production ready:** blocked (independent security review, PIN_PEPPER rotation, Stripe, prices, legal).

## Resume point

If a session ends: check out `dev/final-programme`, read this file, continue at the first row above whose status is not Staging verified or Deferred.
