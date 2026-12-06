# Commercial programme: implementation register (subscription, billing and entitlements)

Maintained by the application developer. Status words are used strictly: **written** (code in the repository), **tested locally** (automated tests pass), **verified on staging** (run against the staging project), **production-ready** (owner-approved and applied). Nothing in this register is production-ready. Last updated 6 Dec 2026, after the Phase 1 audit. Brief: the "Subscription, Billing and Entitlement Engine" instruction of 6 Dec 2026.

Rules that stay in force (CLAUDE.md): no merge, no deploy, no production database change, no live Stripe, and no public-website change without the owner's explicit approval; staff collect, return, transfer and fault-report are never blocked by billing.

## 1. Phase 1 audit: what exists today

Verified by reading the code at `1a04daa` and the website branch through the GitHub API.

| Requirement in the brief | Exists today? | Status | Notes |
| --- | --- | --- | --- |
| Plans table, keys `starter`, `professional`, `business`, `pilot` | Yes (`20261217000100_billing_foundations.sql`) | Tested locally; staging yes; production no | Limits and prices are placeholders: assets 50/250/1000, staff and kiosks and facilities capped, all prices 0 |
| Prices in integer AUD cents, monthly and annual | Columns exist, all zero | Written | No GST field, no versioning, no grandfathering |
| Organisation-level billing account | Yes (`org_billing`) | Tested locally | One row per organisation; no per-facility entitlements |
| Server-side limit enforcement | Yes: triggers on `assets`, `staff`, `facilities`, `kiosks` (`_billing_enforce`) | Tested locally | Counts per organisation, not per facility; one limit per resource; only counts non-retired assets (so archiving frees room, which matches the brief); no override or temporary grant; reactivating a retired item is not a separate path today (retired items are final), so there is nothing to bypass |
| Concurrency safety of limits | Partly | Tested locally (real Postgres suite) | The insert trigger counts inside the transaction but does not take a lock, so two simultaneous inserts at the limit can both pass. **Gap G-1** |
| Feature gating (bulk import, bulk print, NFC, analytics, priority support) | No | Missing | Every implemented feature is available to every organisation. No feature registry, no release-status field |
| Stripe webhook | Partly: signature check on raw body, replay protection (unique event id), out-of-order protection (`last_event_at`), live-mode refused unless allowed | Tested locally | Handles only `customer.subscription.created/updated/deleted`. Missing: `checkout.session.completed`, `trial_will_end`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.upcoming`, `charge.dispute.created`; no fetch-and-reconcile; no stored invoices |
| Stripe Checkout, Customer Portal, plan change, proration, promotion codes | **No.** No Stripe SDK in `package.json`, no checkout or portal route | Missing | The billing page says "online plan changes are not switched on yet" |
| Billing states | `none, trialing, active, past_due, cancelled, suspended` | Written | The brief also lists expiring, grace period and reactivated; grace is derived from `past_due_since + 14 days`; there is no stored trial end |
| Trial (30 days, no card) | No | Missing | `trialing` exists as a state only |
| Grace period | Yes, but **14 days**, hard-coded in `_billing_grace_days()` | Tested locally | Brief proposes 7 days and wants it central and versioned. **Conflict C-3** |
| Scheduled reconciliation (expired trials, missed events) | No | Missing | The daily job route exists (`/api/jobs/notifications`) and can host it |
| Billing notifications | Outbox and de-duplication exist for overdue, fault and inspection alerts | Written | **No e-mail provider is connected, so nothing can be sent.** Billing mail types do not exist yet. **Blocker B-1** |
| Platform owner administration | Yes: `/platform` (operator-only: needs a `platform_admins` row, a verified second factor and an aal2 session), organisation list with counts, "Set up a client", export and delete. Audited in `platform_audit_log` | Tested locally; staging yes | Missing: subscriptions, renewals, failed payments, invoices, suspend and restore (the `suspended` state exists but has no operator button), trial extension, complimentary plans, extra allowances, temporary features, discounts |
| Customer billing dashboard | Read-only `/manage/billing` (owner only): plan, status, usage bars, period end | Tested locally | Missing: trial and grace dates, invoices, payment method, upgrade and downgrade, cancel, usage warnings at 80/90/100 percent, "ordinary managers see usage and can request an upgrade" |
| Billing safety invariant (never block collect, return, transfer, fault) | Yes, tested | Tested locally | Retained. The brief asks for an evaluated "controlled continuity" alternative: still to write (Decision D-6) |
| Append-only billing history | `billing_events` is append-only and tested | Tested locally | Records provider events only; owner-issued overrides will need a second ledger |
| Row-level security, protected billing identifiers | Yes: Stripe ids are never readable by app roles | Tested locally | Retained |
| Website integration contract | Partly: `docs/BILLING_ARCHITECTURE.md` section 1 and the marketing author's handoff | Written | Needs the new catalogue and the authenticated checkout and portal endpoints; see section 3 |

## 2. Conflicts to resolve before replacing anything

| # | Conflict | Recommendation |
| --- | --- | --- |
| C-1 | **Entitlements today are per organisation, the brief wants them per facility** (different plan per facility, no pooling unless an enterprise contract allows it). The current plan row also caps facilities, staff and kiosks, while the brief makes staff unlimited and prices per facility. | Add a `facility_entitlements` table (one row per facility: plan, interval, effective dates, asset limit, kiosk allowance, overrides) and make the enforcement trigger read it. Keep `org_billing` for the Stripe customer and subscription. Pricing "per facility" then maps to one Stripe subscription item per facility. This replaces `_billing_enforce`, which is our own code and not yet in production, so replacing it is safe. |
| C-2 | **The NFC badge sign-in I built on 6 Dec is available to every organisation, and the owner told me each owner decides whether to use it. The brief makes NFC staff sign-in a Plus-only feature.** | Gate it behind the feature registry (Plus, or any facility with a granted temporary feature). Organisations with no billing row (the pilot) keep it so existing behaviour is preserved. **Needs your confirmation, D-1.** |
| C-3 | Grace period is 14 days in the code; the brief proposes 7 days. | Move to the central registry as a versioned value, default 7 days. Needs your confirmation, D-2. |
| C-4 | Bulk asset import and bulk QR printing (tick-all, print-all) already work for everyone; the brief makes them Standard and Plus only. | Gate them only for organisations that have a paid or trial subscription on Essential. Pilot organisations are unaffected. Existing customers (none are live) keep what they have. |
| C-5 | **Website branch `codex/public-website` has its own owner console (`/admin`) and migration that overlap ours.** (a) Its migration file is numbered `20261203000100_platform_admin.sql`, the same version number as our `20261203000100_integrity_patch.sql`, which would clash in the migration history. (b) It redefines `create_organization_with_facility`, which we have changed since. (c) Its owner check is a single configured user id with no second factor, while `/platform` requires a verified authenticator code. (d) Its `platform_admin_log` duplicates our `platform_audit_log`. (e) It edits managers with roles `owner` and `manager`; our roles are now `owner, org_admin, facility_manager, viewer, maintenance_*, auditor`, so its manager screens would write values our database now rejects. (f) Its price settings hold one monthly and one annual price (129 and 1290), which contradict the catalogue. | Do not merge either console independently. Keep `/platform` as the one owner console (this brief says to extend it). Reduce the website's `/admin` to website text only, drop its facility and manager editing, renumber its migration, and make prices come from the catalogue. This is for ChatGPT and you to agree; I will write the contract (section 3) and not touch the website branch. |
| C-6 | `docs/BILLING_ARCHITECTURE.md` is a design written before the build and is partly stale (it says nothing is implemented). | Rewrite it after the registry lands, not before. |
| C-7 | The brief says Essential/Standard/Plus; existing keys are `starter/professional/business` and the marketing contract uses them. | Keep the keys. Only display names change (Essential, Standard, Plus). |

## 3. Integration contract for the website (draft, nothing implemented)

The website must not hold prices of its own. It reads one public catalogue.

1. **Source of truth:** the plan registry in the database (versioned), exposed read-only through one public, cacheable endpoint (`GET /api/plans`) that returns, per plan: key, display name, monthly and annual price in integer AUD cents, tax treatment (`exclusive` until you decide), active asset limit, feature list with each feature's release status (`included`, `implemented`, `enabled`, `roadmap`), trial days. The pricing page renders from this and shows "coming soon" for any feature whose status is not `enabled`.
2. **Sign-up hint:** `/signup?plan=<key>&interval=<monthly|annual>`, validated against the catalogue and kept only as a short-lived hint; it can never start a charge.
3. **Checkout:** only from the authenticated billing page (a server action taking a plan key and interval, never a price or organisation id). The website's buttons stay "enquire" or "start free trial" until this exists.
4. **Portal:** authenticated billing page only.
5. **Responses the website may rely on:** `upgrade_required` (resource, current, limit, plan, options) and a subscription status object (state, trial end, grace end, renewal date).
6. No payment details are ever collected on the public website.

## 4. Decisions needed from the owner

**Answered 6 Dec 2026 ("your recommendations"): D-1 NFC Plus only for paying customers (pilot keeps it); D-2 grace 7 days; D-3 prices exclude GST with tax invoices (accountant to confirm); D-4 downgrade at the end of the paid period, nothing deleted. D-5, D-6, D-7 are still open; D-7 is built as recommended (reason, expiry, audit) but not yet exposed on a screen.**


| # | Decision | My recommendation |
| --- | --- | --- |
| D-1 | NFC sign-in: Plus plan only (as the brief), or available to all with the owner's switch (as built)? | Plus only for paying customers, always on for pilot organisations |
| D-2 | Failed-payment grace period: 7 days (brief) or the current 14 | 7 days, changeable in one place |
| D-3 | GST: are the prices GST-exclusive or inclusive, and do invoices need to be tax invoices? | Exclusive, tax invoices through Stripe Tax; confirm with your accountant |
| D-4 | Downgrade timing: immediately or at the end of the paid period | End of the paid period; asset limit applies to new additions only, nothing is deleted |
| D-5 | Trial: 30 days without a card is in the brief. What happens at the end if no card is added? | Read-only for growth (like a cancelled plan), collect and return keep working, 30 more days of access to export |
| D-6 | The safety rule means customers who stop paying can keep collecting and returning forever. Keep that, or add a time limit (for example 90 days after expiry, then a "contact us" notice) | Keep it unlimited for now, record the commercial risk (done in section 5), revisit after launch |
| D-7 | Can the owner (you) give complimentary or discounted plans, extra assets and temporary features from `/platform`? | Yes, each with a reason, an expiry and an audit entry |

**6 Dec 2026, activation milestone:** see `docs/CUSTOMER_ACTIVATION_INTERFACE.md` for the exact interface and `docs/DECISION_LOG.md` D-045. Still open: D-5 trial-end behaviour is built as recommended (growth blocked, collect/return keep working); D-6 unchanged; D-7 built in the database, no screen yet.

## 5. Commercial risk of the safety rule (for D-6)

Today an organisation whose subscription ends can still collect, return, transfer and report faults indefinitely, because we deliberately never block care-critical operations. The commercial exposure is that a customer could stop paying and keep using the core product for free. Mitigations already in place: nothing new can be added (assets, facilities, tablets), premium features stop, the manager sees a banner on every page, and history is never deleted. Options: (a) keep as is; (b) a long continuity window (for example 90 days) after which a warning shows to staff at sign-in but never blocks; (c) an emergency-access flag the owner can set per organisation. Not recommended: any hard block of collect or return.

## 6. Work plan and status

| Phase | Work | Status |
| --- | --- | --- |
| 1 | Audit | **Done** (this document). No code changed. |
| 2 | Canonical plan registry (versioned, in cents, features with release status); facility entitlements; temporary grants | **Database part written and tested locally** (migration `20261227000100`). Not applied to staging or production. Still to do for this phase: Stripe price mapping from server configuration (needs the Stripe test account), operator screens (Phase 6) |
| 3 | Lock-safe limits (G-1), structured over-limit error, feature gate service and database checks | **Database part written and tested locally**: one lock per organisation, structured error (resource, current, limit, plan), reactivation and facility moves counted, bulk import and NFC checked in the database. Real-Postgres race test passes (20 simultaneous adds on a facility with 2 places left add exactly 2; without the lock all 10 slipped through). Still to do: app-side locked-feature screens and upgrade prompts for managers, bulk QR print gate, CSV import error display |
| 4 | Stripe Checkout, Customer Portal, status and catalogue routes (no SDK needed) | **Written and tested locally against a stand-in server.** Not yet run against Stripe: needs your Stripe test account, six test price ids and a webhook secret |
| 5 | Renewal lifecycle, remaining webhook events, reconciliation in the daily job, billing notifications | Not started. Notifications need an e-mail provider (B-1) |
| 6 | Operator billing screens and the customer billing dashboard | Not started |
| 7 | Website contract (section 3) | Drafted above |
| 8 | Security, concurrency, billing, regression tests (Stripe test clocks) | Not started |
| 9, 10 | Independent review; production readiness | Owner-gated |

## 7. Launch blockers specific to this programme

B-1 no e-mail provider (no billing or any other e-mail can be sent). B-2 no Stripe test account, price ids or webhook secret supplied. B-3 GST and plan terms undecided (D-3). B-4 website branch conflicts (C-5) unresolved with ChatGPT. B-5 the 22 existing pending production migrations plus the NFC one are not applied; billing work will add more.
