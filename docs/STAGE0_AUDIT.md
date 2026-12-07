# Stage 0: current application audit and expansion plan

Written 7 Dec 2026 for the brief "Commercial Platform Expansion and Staged Development". **Audit and plan only: no feature code was written.** Branch `dev/platform-expansion` (made from `dev/new-features`, commit `3abf7d7`).

## 0. How this was checked

- I read the code on `dev/new-features`, which is the newest line of work.
- I read the 47 database migrations, the app routes and `lib/`.
- I read the live status register (`docs/LAUNCH_READINESS.md`).
- I checked the open pull requests and the other branches.
- I read the production and staging Supabase logs, read-only.
- Test results are the real runs from 7 Dec 2026:
  - Vitest with real Postgres: 962 passed.
  - Playwright browser tests: 128 passed, 4 skipped.

**Status words:**
- **Verified**: tested on the hosted staging project (or with a browser against staging).
- **Unverified**: built and covered by automated tests on local databases only, never checked on staging.
- **Partial**: some of what the brief asks for exists.
- **Not implemented**: nothing exists yet.
- **Requires correction**: something exists but is wrong or unsafe.

Nothing below is verified on **production**. Production still runs the first 5 migrations and the old app.

## 1. Component assessment

| Component | Status | What exists (evidence) | Gap against the brief |
| --- | --- | --- | --- |
| Owner portal (`/platform`) | Implemented and verified (structure) | Separate login `/platform/login`. Platform roles `owner` and `service_admin`, with a mandatory authenticator and aal2 enforced in the database (`is_platform_staff`). Pages: overview (counts only), clients, customers and contacts, platform staff, MFA recovery, plan changes. Actions are audited (`platform_audit_log`). | No Billing & Pricing module, no Plan Builder, no feature catalogue editor, no promotions, no revenue or invoice view. |
| Manager portal (`/manage`) | Implemented; mostly verified | Board, assets, labels, staff and imports, guests, equipment allocation and docks, jobs, maintenance, handover, reports, history and audit, settings, facilities, team, billing, plan items, welcome. | No "Inspections & Tasks" section, no templates, no recurring tasks. The new handover, plan-items and billing/change pages have not been browser-checked. |
| Staff interface (QR `/a/[token]`, tablet `/kiosk`) | Implemented and verified | Two-step Employee ID + PIN. Collect, return, fault, hand-over, shift choice, handover confirmation on the tablet. Rate limited and idempotent. | No task list, no inspection or checklist flow, no photo capture. |
| Authentication and authorisation | Implemented and verified | Supabase Auth for managers. Roles: owner, org_admin, regional_manager, facility_manager, viewer and job roles. `_require_permission(org, facility, perm)` in every SECURITY DEFINER function. Optional customer MFA with recovery. Staff use PIN hashes (pepper). | Production `PIN_PEPPER` must be rotated. Leaked-password protection is off. |
| Facility isolation | Implemented and verified | RLS on every table. App roles have no direct writes. Attack script, 187 checks on staging (3 Dec). Facility grants per manager. | Needs re-running after the new migrations. Private file storage (needed for evidence photos) doesn't exist yet. |
| Equipment registration | Implemented and verified | Assets, categories, bulk spreadsheet import, QR labels, NFC stickers, move and archive. | Registration fields are fixed. No custom fields per category (Stage 3). |
| QR scanning | Implemented and verified | Unguessable label tokens and short codes. Paused, missing and retired states give clear messages. | Not used yet to prove "I am at this item" during an inspection (Stage 4). |
| Checkout, return, exchange | Implemented and verified | One transaction with row locks, unique open-custody index and idempotency keys. Returns always work, even for paused, expired or suspended items. Direct hand-overs with accept/decline. | none |
| Fault reporting | Implemented but unverified (faults); jobs verified | Staff fault reports create an asset status and a job. Jobs have priority, assignment, receive and complete, plus an append-only `job_events` log. Pop-ups for new jobs. | Fault categories are fixed (Stage 3). No severity scale or quarantine approval flow (Stage 6). |
| Existing inspections | Partial (verified for what exists) | `maintenance_plans`: one repeating inspection per item, every N days, optional checklist, optional "stop collection when overdue". `record_inspection` makes a pass or fail record in the append-only `maintenance_records`. A fail sends the item to faulty. Due alerts. | No templates or versions, no field types, no evidence, no QR proof, no staff-performed inspections (managers record them), no integrity flags. |
| Allocated vs shared equipment | Implemented; mostly verified | Allocation modes: pool, dedicated, restricted by designation. PCA pool. RN/EN/TL dedicated. Bulk allocation by designation. Dock reservations. | none for this brief |
| Shift configuration | Implemented but unverified (new rules) | Up to 6 shifts per facility, overnight allowed, overlaps up to 2 h. Due at end of shift; staff choose their shift or a double. Daylight-saving tests exist. | Recurring tasks need the same shift engine (`_shift_instances` can be reused). |
| Notifications | Partial | Outbox with dedupe, retries and recipients. Kinds: overdue, fault, maintenance due, auto-missing, guest ended, handover, plus owner notices. Templates are written in code. | **No email provider connected.** Scheduler runs **once a day** (Vercel cron). Templates aren't editable (Stage 3). No SMS (deferred). |
| Stripe subscriptions | Implemented but unverified | No Stripe SDK: a small `fetch` client. Checkout, customer portal, plan change with proration, signed webhook with replay and out-of-order protection, `billing_events` ledger. Paid access only from the signed webhook. Setup fee on the first checkout. Promotion codes allowed in Checkout. | **Never run against real Stripe test mode.** Stripe price IDs come from **environment variables** (`STRIPE_PRICE_*`), so changing a price needs a redeploy: this is the central Stage 1 gap. No refund or invoice views. |
| Plan limits and entitlements | Partial; requires correction | `plans` (prices, limits, sort order, public flag, version), append-only `plan_price_history`, `features` + `plan_features`, `facility_entitlements` (per facility), `entitlement_grants` (time-limited feature or extra-assets overrides). Item limits are enforced in the database. Paused labels when over the limit. | Only **2 features are actually enforced** (`bulk_import`, `nfc_signin`). The rest are labels only. Feature states are `roadmap/implemented/enabled`, not the six states in the brief. No dependencies or categories. Setup fee is one environment price ID, not per plan. Stale `commercial_settings.trial_days = 30` is still in the database (the app ignores it). |
| Database structure | Implemented and verified (staging) | 47 additive migrations. Append-only ledgers (events, audit, maintenance records, handovers, plan changes). Every foreign key has an index (tested). | Production is 42 migrations behind. |
| Automated tests | Implemented | 81 unit/DB test files. Real-Postgres concurrency suite. 16 Playwright specs with axe accessibility scans. Staging browser scripts. Migration lint. Secret scan. | Manager pages need a real sign-in, so most are checked with staging scripts, not CI. No Stripe test-mode run. |
| Deployment configuration | Requires correction | Vercel `syd1`, deployed from `main`. Daily cron. CI (lint, typecheck, tests, real Postgres, e2e), CodeQL, gitleaks, dependency review. | **Preview deployments use the production database** (found 7 Dec, see §3). `main` has no branch protection. Backups and restore drill not verified. No monitoring. |
| Active branches and pending work | see §2 | | |

## 2. Active branches and how to avoid conflicts

| Branch | PR | State |
| --- | --- | --- |
| `main` | | Production. Old app with 5 migrations. |
| `integration/rc1` | | App plus website release candidate, not merged. |
| `dev/critical-fixes` | https://github.com/immohit6/AssetTap/pull/13 → `integration/rc1` | Awaiting owner review. On staging. |
| `dev/new-features` | https://github.com/immohit6/AssetTap/pull/14 → `dev/critical-fixes` | Awaiting owner review. On staging. |
| `codex/public-website` | https://github.com/immohit6/AssetTap/pull/11 (draft) | Website branch belonging to someone else. **Not to be modified.** Has a migration with the same number as one of ours (`20261203000100`) and its own `/admin` with a server key. Reconciled only on `integration/rc1` (owner chose `/platform`). |
| `dev/commercial-programme` | https://github.com/immohit6/AssetTap/pull/10 (draft) | Older CI-only branch. |
| Dependabot PRs 2 to 7 | | TypeScript 7 and `@types/node` 26 must stay held (`CLAUDE.md`). |

**Strategy:**
- Each stage gets its own branch, cut from the newest reviewed line: `dev/stage1-pricing` from `dev/new-features` for now, rebased once #13 and #14 are merged.
- One stacked PR per stage, never merged without approval.
- New migrations get numbers after `20261231001500`, starting at `20270101000100`, so filename order stays correct.
- Nothing is applied to staging until that stage's tests pass. Nothing touches production.
- I won't touch the website branch. Stage 1's public catalogue keeps the existing `/api/plans` contract the website already reads.

## 3. Security findings and risks

| # | Severity | Finding | Action |
| --- | --- | --- | --- |
| S-1 | High (configuration) | **Vercel preview deployments use the production database.** Seen in production logs on 7 Dec; no data changed. Any preview link can talk to real data. | Owner sets Preview-only environment variables to staging (steps in `docs/DEPLOYMENT.md`). **Required before any stage is previewed.** |
| S-2 | High (owner) | Production `PIN_PEPPER` was shown in a chat. | Rotate before real customers (planned re-issue of PINs). |
| S-3 | Medium | Leaked-password protection is off. | Supabase setting, needs the paid plan. Owner decision. |
| S-4 | Medium (commercial integrity) | Plan features are mostly not enforced. A plan can "lack" a feature that still works. | Stage 2: central `_require_feature` on every gated function, plus tests that call each function directly. |
| S-5 | Medium | Prices come from environment variables. A price change needs a redeploy, and two sources of truth can disagree. | Stage 1: price IDs live in the database as immutable price versions; environment variables become a fallback only. |
| S-6 | Low | Stale `trial_days = 30` setting is still stored. | Stage 1: set to 0 and stop reading it. |
| S-7 | Medium (for Stage 4) | No private file storage. Evidence photos need a private bucket with facility-scoped access, signed URLs, size and type checks, and retention. | Designed in Stage 4. No photos stored before then. |
| S-8 | Medium (for Stages 4 and 5) | Scheduler runs daily only. Shift-based tasks, reminders and escalations need it at least every 15 minutes. | Recommend Supabase `pg_cron` inside the database (no extra service or cost on the current plan; to be confirmed), or Vercel Pro cron (costs money: owner decision). |
| S-9 | Info | The website branch's admin functions trust an actor ID passed in by the caller and use the server key. Only safe because they're limited to the server role. | Already excluded by the `/platform` decision. Don't merge `/admin`. |
| S-10 | Info | Production is 42 migrations behind; `main` is unprotected. | Release plan after owner approval; turn on branch protection. |

## 4. Conflicts with the new brief

1. **Plan names and keys.**
   - Database today: `starter` = Essential, `professional` = **Standard**, `business` = Plus. Prices $9.90 / $19.90 / $39.90 a month, limits 10 / 30 / 100.
   - Brief: Essential / Standard / **Professional** at $29 / $49 / $89, setup fees $99 / $199 / $299.
   - A plan called "Professional" whose internal key means something else is a trap. Proposal: keep the keys stable, rename the displayed names, and set the new prices as **new price versions** (old subscribers keep their price unless migrated).
   - Owner to confirm the prices are AUD excluding GST, and how GST is shown (status register row D-04).
2. **"Deferred" features that already exist.** NFC staff badges and smart docks (electronic locking, dock detection) are already built and on staging (D-047 to D-050). Bulk asset registration exists too. I won't extend them without approval, and will mark them in the catalogue as `pilot` or `internal testing` rather than "available", unless you decide otherwise.
3. **Inspections exist in a simple form.** The plan is to *extend* `maintenance_plans`/`maintenance_records` and `jobs`, not build a second inspection system. Existing records stay readable as "version 0" inspections.
4. **Setup fee is one environment price for everyone.** The brief wants one per plan, with waivers and discounts. That's handled in Stage 1.
5. **Annual prices exist today** (10 months for 12). The brief says monthly first; annual stays supported but unpublished until you switch it on.

## 5. Proposed architecture (summary)

### Commercial core (Stages 1–2), extending what exists

- **`plans`**: stays as the stable identity (key, display name, public flag, sort order, archived).
- **`plan_versions`** (new, append-only once published):
  - prices, setup fee, limits (assets, staff, managers, kiosks, facilities), feature set;
  - status `draft → scheduled → published → retired`, with `effective_from`.
  - Publishing creates the matching Stripe Price objects (recurring + setup, monthly and annual) through the API and stores their IDs.
  - Existing rows in `plan_price_history` become version 1.
- **`stripe_prices`**: `(plan_version, kind, interval) → stripe price id`. Prices are never edited, only new ones made.
- **Subscriptions** record the `plan_version` they are on. That gives grandfathering. A controlled migration moves selected customers to a newer version with notice, using proration and the existing `plan_changes` and owner-notice machinery.
- **`promotions` and `promotion_redemptions`**:
  - percentage or fixed amount, duration (once, repeating N months, forever), redemption limit, expiry;
  - plan and facility restrictions, setup-fee-only or recurring-only, private offers tied to one customer;
  - disable for future use.
  - Each one mirrors a Stripe Coupon and Promotion Code. Our database decides eligibility; Stripe charges.
- **Feature catalogue**: extend `features` with category, the six states (development, internal testing, pilot, available, disabled, deprecated), dependencies, usage-limit keys and an audit trail.
  - Only `available` features can be put on a public plan, enforced in the database.
  - `entitlement_grants` remains the facility override.
  - **Never gateable**: security, tenant isolation, audit logging, returns and history access. They are hard-coded as "core".
- **One enforcement point**: `_require_feature(facility, key)` / `facility_has_feature` in every gated function, plus a server helper for pages. Tests call each gated function directly with and without the feature.
- **Commercial audit**: extend `platform_audit_log` actions. Owner-only (`is_platform_admin`), fresh authenticator code for price and promotion publishing.
- **Revenue views**: read from Stripe (invoices, payment status) through the server, plus our `billing_events` and `plan_changes`. Aggregates only by default.

### Operations (Stages 3–7)

- **Templates**: `form_templates` and `form_template_versions`. The field definition is JSON validated by a strict schema (fixed field types, conditional rules as data, no code). Global (owner) or per facility (manager, if their plan allows). Submissions store the exact version ID.
- **Inspections**:
  - `inspection_runs`: start and finish times from the server clock, staff identity, QR verification result, answers, evidence references, outcome.
  - Built on templates and linked to `maintenance_plans`.
  - A fail creates a draft fault job.
- **Evidence**: private Supabase Storage bucket. Paths keyed by organisation and facility, storage RLS through a definer check, short-lived signed URLs, image type and size limits, perceptual hash to flag reused photos. No resident images (on-screen guidance, plus manager review).
- **Integrity flags**: computed rules (too fast, identical answers, bursts, reused photo hash, missing evidence, retrospective, QR mismatch). Each is a *review item* with a manager resolution note. No automated consequences.
- **Recurring tasks**:
  - `task_schedules` (rule, shift, assignment, template, evidence, reminders, escalation);
  - `task_occurrences`, unique on `(schedule_id, occurrence_key)` so generation can be repeated safely;
  - `task_events`, append-only.
  - Claiming uses a row lock and conditional update (only one person can claim).
  - Reuses `_shift_instances` for shifts, overnight and daylight saving.
- **Maintenance and quarantine (Stage 6)**: extends `jobs` (work orders) and asset statuses. Return to service needs a specific permission and is recorded. Unsafe items block checkout but never block returns.
- **Reporting (Stage 7)**: database views and functions per facility, with filters. Owner access to detailed records requires an audited, purpose-stated break-glass grant.

## 6. Implementation sequence (each stage stops for approval)

| Stage | Contents | Depends on | Needs from owner |
| --- | --- | --- | --- |
| **1. Pricing and billing** | Plan versions, Stripe Price creation from the owner portal, per-plan setup fee and waivers, promotions/codes/private offers, scheduled price changes, grandfathering and controlled migration, invoice/payment/revenue view, webhook additions (refunds, invoice failed or paid), remove the stale trial setting | S-1 fixed; Stripe **test** keys | Confirm prices, GST display and plan names; Stripe test keys through the secure form |
| **2. Plan and feature builder** | Plan builder (create, rename, duplicate, archive, publish, reorder, preview, schedule), feature catalogue with states and dependencies, overrides, central enforcement plus direct-call tests, public catalogue from the database | 1 | Which current features are `available` vs `pilot` |
| **3. No-code templates** | Template engine, field types, conditional fields, versions, preview, categories, fault categories, notification templates | 2 (gated by plan) | Starter template set (generic, not clinical) |
| **4. Smart Inspections** | Inspection runs, QR verification, evidence storage, integrity flags, supervisor verification | 3; storage design; scheduler (S-8) | Photo retention period; scheduler choice |
| **5. Recurring tasks** | Schedules, occurrences, assignment and claiming, lifecycle, Inspections & Tasks navigation | 3–4; scheduler | none beyond the scheduler |
| **6. Maintenance and quarantine** | Work orders, severity, quarantine, service/calibration/warranty, return-to-service approval | 4–5 | Who may approve return to service |
| **7. Reporting** | Manager dashboard, filters, exports, owner aggregates with audited detail access | 1–6 | none |
| 8. Deferred | Nothing built; interfaces kept | | Separate approvals |

Each stage delivers:
- migrations with written rollback steps (forward-only fix migrations; rollback of a staging apply is documented per migration);
- DB tests with two fictional facilities, plus direct-call and bypass tests;
- concurrency tests where relevant;
- unit and browser tests;
- lint, typecheck, build and migration lint;
- staging apply and staging browser check;
- the 12-point delivery report.

## 7. Decisions needed before Stage 1

**Answered 7 Dec 2026 (D-053):** 1 done for `dev/new-features` (branch-scoped variables, verified); 2 yes, ex-GST shown "+GST"; existing customers keep their price; 3 Stripe test keys saved in Vercel for the branch, agent key pending (network secret, next session); 4 Supabase `pg_cron`; NFC and docks = pilot. Still open: 5 (merge order of #13 and #14).


1. Fix S-1 (preview database) in Vercel, or let me do it with a Vercel token through the secure form.
2. Confirm Stage 1 prices, setup fees, AUD ex-GST and plan display names. Should existing plan keys keep their history?
3. Stripe **test** secret key, and test webhook secret, through the secure form. No live keys.
4. Scheduler (needed from Stage 4): Supabase `pg_cron` (recommended) or Vercel Pro cron (costs money).
5. Merge order: should #13 and #14 be reviewed first, so Stage 1 starts from a merged base?
