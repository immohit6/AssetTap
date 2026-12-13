# Decision log

Newest status wins. Each entry: what was decided, why, and whether it still stands. Reversals are kept, not deleted, so the reasoning is never lost. IDs are stable; reference them in commits and PRs.

Status key: **Active** = in force. **Superseded** = replaced (see pointer). **Pending** = proposed, awaiting owner approval.

## Owner decisions

| ID | Date | Decision | Status |
| --- | --- | --- | --- |
| D-001 | 1 Dec | Pilot scope: no Stripe, no platform dashboard, no notifications, no transfers, no multi-facility UI "yet"; schema left open for them. | **Superseded** by the Master Commercial Development Programme (2 Dec): all of these are now in scope in phases. |
| D-002 | 1 Dec | Managers use Supabase Auth email+password; floor staff have no accounts. | **Active.** (Staff still never get Supabase accounts.) |
| D-003 | 1 Dec | Two ways to transact: phone via QR (`/a/[token]`) and shared kiosk tablet (`/kiosk`). | **Active.** |
| D-004 | 1 Dec | Work on a branch, open a PR, never commit secrets; repo is public. | **Active.** Repo visibility to be revisited (see D-P3). |
| D-005 | 2 Dec | Production database is a new Supabase project in Sydney; Tokyo project is test only. | **Active.** |
| D-006 | 2 Dec | Production hosting on Vercel from `main`, function region `syd1`. | **Active.** |
| D-007 | 2 Dec | Staff sign in with their Employee ID (chosen over random PIN and over ID + own PIN), knowing it is guessable. | **Superseded** by D-009. |
| D-009 | 2 Dec | Programme requirement: **Employee ID plus a separate personal PIN**, safe migration of existing credentials, per-person and per-source rate limiting, protection against facility-wide lockout abuse. | **Active** (Phase 2). Implementation design below (D-P1) is **Pending** approval. |

## Technical decisions (made by the engineering side; reversible)

| ID | Decision | Why | Status |
| --- | --- | --- | --- |
| D-008 | Staff sign-in hashed as `HMAC-SHA256(PIN_PEPPER, facility_id:credential)` in Node; database never sees plain value; stored in `staff.pin_hash`. | A database leak alone must not reveal short secrets; per-facility salt prevents cross-site matches. | **Active**, to be reshaped by D-P1. **Superseded by D-025 (in the repository).** |
| D-010 | All writes via `SECURITY DEFINER` functions; app roles have no table write privileges; staff path callable by `service_role` only. | Single audited choke point; makes RLS bypass bugs unreachable. | **Active.** Keep for all new features. |
| D-011 | Failures from `perform_asset_action` are **returned** (`ok:false`), not raised. | A raised error rolls back the failed-attempt record and breaks rate limiting. | **Active.** |
| D-012 | Per-facility advisory lock in `perform_asset_action` before counting attempts. | Without it 20 parallel guesses got through instead of 5 (found with a real-Postgres test). | **Active**; re-evaluate lock scope when facilities have many concurrent users. |
| D-013 | Idempotency: original response stored on the event row and replayed; a key cannot be reused by a different person. | Safe retries on flaky mobile signal. | **Active.** Client must use one key per intended action (bug B-2). |
| D-014 | Composite foreign keys `(x_id, facility_id)` / `(facility_id, org_id)` on every child table. | Makes cross-tenant references impossible at the data layer. | **Active.** |
| D-015 | Append-only `asset_events` and `audit_log` via revoked privileges **and** triggers. | History must survive even a compromised owner role. | **Active.** Org deletion must use a controlled purge path (Phase 7). |
| D-016 | Read `.xlsx` with `read-excel-file`, not SheetJS `xlsx`. | npm `xlsx` is stale (0.18.5) with known vulnerabilities. | **Active.** Add decompression-size guard (B-6). |
| D-017 | TypeScript pinned to 5.9.x; `@types/node` on the 22 line; ESLint 9. | TS 7 is a rewrite (Dependabot PR fails CI); types must match the Node 22 runtime. | **Active.** Close the corresponding Dependabot PRs or add ignore rules. |
| D-018 | React `cache` for the per-request manager context; membership lookup removed; PIN banner in `Suspense`. | Cut ~9 sequential round trips per page to ~4 (production logs). | **Active.** |
| D-019 | Production function region `syd1` in `vercel.json`. | DB calls fell from ~700 ms to ~26 ms (Supabase logs). | **Active.** |
| D-020 | Migrations applied to hosted projects through the Supabase API. | CLI not available in the sandbox. | **Active, with a caveat:** recorded versions differ from repo filenames; see `docs/DEPLOYMENT.md`. |
| D-021 | CSP uses `'unsafe-inline'` for scripts/styles. | Next.js inline bootstrap; nonce CSP needs per-request rendering. | **Active, weak.** Nonce-based CSP is a Phase 2/9 item. |
| D-034 | Automatic missing-equipment escalation is a per-facility option (1 to 90 days after due plus grace; off by default), run by the scheduled job through a service-role function. It is independent of the email alert switch: items are flagged even when alerts are off, and managers are only emailed when alerts are on. The item is locked and re-checked before flagging (skip-locked), so a staff return racing it gives exactly one outcome (proved on real Postgres). | **Active** |
| D-038 | **Customer offboarding (gap 1 of the retention review).** One service-role function deletes a whole organisation, including the append-only history, because a customer who leaves is entitled to have their data removed. Safeguards: exact organisation name, refusal while billing is active/trialing/past due, a permanent operator-log entry written first, and the append-only triggers gain a single exception for DELETE of rows whose organisation matches a transaction-local setting that the function sets and clears (privileges already deny every app role; updates and truncate stay refused). Export first, always: `export_organisation` omits credentials and secrets. Manager sign-in accounts are removed separately. Backups keep the data until they expire. | The owner's retention review required a tested export-then-delete path before the first customer who might leave. | **Active in the repository; not applied to hosted databases.** |
| D-037 | **Platform operator view (Phase 6, early).** `platform_admins` (set by SQL only, never by the app) plus a separate `/platform` page. `is_platform_admin()` requires membership in that table, a verified authenticator AND a session that used its code, so it is stricter than customer MFA. The overview is a counts-only function (no names, emails, Employee IDs or equipment names) and each look is written to an append-only `platform_audit_log`. No operator can read or change customer data through it. Support access to a customer's data (M2.5) is deliberately NOT built. | D-P2 asked for a separate operator role with MFA; counts-only keeps the operator out of personal data by construction. | **Active in the repository; not applied to hosted databases.** |
| D-036 | **Billing foundations (no payment provider yet).** Billing limits only growth, never staff operations (D-P7): a `BEFORE INSERT` trigger on assets, staff, facilities and kiosks checks the plan and billing state; collect/return/transfer/fault paths do not touch it. No billing row means the free pilot plan with no limits, so existing organisations and tests are unaffected. States none/trialing/active/past_due/cancelled/suspended; past_due keeps growth open for 14 days; downgrade or cancel never deletes data. Retired items and inactive staff do not count toward limits. The Stripe webhook uses Node crypto for signature checking (no new dependency; Stripe's published scheme), takes the organisation and plan from metadata WE set when creating the subscription (never a price-id guess), applies events through one service-only function that is idempotent on the event id and ignores older events, and refuses live-mode events unless `STRIPE_ALLOW_LIVE=1`. Paid plan limits and prices are placeholders pending owner decisions (GST, limits, trial, proration). | Keeps money problems from ever stopping care-critical scans while still protecting the business from unlimited free growth. | **Active in the repository; not applied to hosted databases.** |
| D-035 | **Manager two-step sign-in (M2.3, part).** Supabase TOTP (authenticator app). Owners and administrators must enrol before any manager page opens; anyone with a confirmed authenticator must enter a code on every new sign-in. It is enforced twice: in the app (manager pages redirect to `/mfa`) and in the database (`_mfa_ok()` is checked by `_require_permission`, `my_permissions` and the row-level-security helpers), so a stolen password used directly against the database sees nothing and changes nothing. Facility managers and viewers may enrol but are not forced (D-P2 asked for MFA for platform admins and owners; extending to scoped roles is a one-line change in `lib/mfa.ts`). Reset path for a lost phone is support-only: delete that person's row in `auth.mfa_factors` (runbook in `docs/DEPLOYMENT.md`); there are no self-service recovery codes yet. |
| D-033 | **Deviation from the roadmap wording for M4.1:** the working facility is chosen with a validated cookie (`at_facility`), not a facility id in every page address (`/manage/f/[facility]/…`). The cookie only picks among facilities row level security already shows the person (anything else is ignored), and every manager page filters by the chosen facility id, so it is no weaker than an id in the address. Reason: putting the id in every address means rewriting every link, redirect and return path across the manager area, a large and risky change for the same protection. Cost: two browser tabs share one choice; a bookmark does not remember the facility. Can be revisited later. Facility archiving is not built yet. | **Active** (owner to confirm) |
| D-032 | Inspections (M3.7): a plan belongs to one item and repeats every N whole calendar days in the facility time zone (not 24-hour blocks), counted from when the inspection was recorded. A fail never silently passes: it makes the plan due now and moves an available item to faulty (an item that is out is left alone). Overdue plans can optionally block a new collect only; returns, hand-overs and fault reports are never blocked, matching the rule that returns must always work. Records are append-only. Alerts reuse the outbox with one alert per plan per due date per person. | **Active** |
| D-031 | Notifications (M3.3/M3.4) are built as a queue first: alerts are written to a de-duplicated outbox, and a separate worker with an injected sender delivers them. The provider is not chosen yet (D-P6, needs a sending domain). Alerts are opt-in per facility. Payloads never hold personal details beyond the recipient's own e-mail, so a leaked queue or a misdirected mail reveals no staff information. Escalation goes to owners only. | A queue with leases, retries and a dead-letter state is the part that must be right whichever provider is used; it can be tested fully without one. | **Active in the repository; not applied to hosted databases; sending disabled until M7.1.** |
| D-030 | Usage reports (M3.9) count a "collection" as a staff member collecting an item (event type `collected`); a hand-over continues the same use, so it adds hours but not a collection. Hours are measured from custody rows clipped to the chosen range; days and shifts use the facility's time zone. Equipment import reuses the staff-import file reader and treats the browser as untrusted (rows are re-validated on commit). | One clear definition managers can explain to staff; reuses the audited file-reading path instead of adding a second one. | **Active in the repository; not applied to hosted databases.** |
| D-029 | Missing equipment (M3.5) is a manager decision, not an automatic one, for now: a facility cannot yet flag items missing on a schedule because there is no job runner (M7.2). Staff cannot clear a missing item; recovery requires a recorded condition. | Avoids silently changing custody records on a guess; keeps one accountable person in the loop. | **Active in the repository; not applied to hosted databases.** |
| D-028 | Hand-overs (M3.2) are added as four more actions of `perform_asset_action` (offer, accept, decline, cancel) rather than a second public function, so every existing guarantee applies unchanged: ID + PIN, scoped limits, per-asset lock, request keys, replay. The new work lives in internal functions (`_transfer_step`, `_end_pending_transfer`, `_expire_pending_transfers`), which starts the split of that large function (T-12). Hand-overs are giver-initiated; offers last 30 minutes and expire lazily under the asset lock (no job needed). | Smallest safe change to the most critical function; no new staff entry point to secure. | **Active in the repository; not applied to hosted databases.** |
| D-027 | Due times (M3.1) are fixed at collection and stored on the custody row (`custody.due_at`), computed from the facility's rules and time zone at that moment; later rule edits apply to new collections only. Shifts are local wall-clock times (`time`), converted with the facility's zone, so they stay put across daylight-saving changes; a shift end that falls in a skipped or repeated hour resolves to a time within an hour of the intended one. | Predictable for staff (the time they were told does not move), simple to audit, and cheap to query for alerts. | **Active in the repository; not applied to hosted databases.** |
| D-026 | Ledger privacy (M2.4): the permanent record holds no staff names; the only path that may change a ledger row is `anonymise_staff` (and the one-off migration scrub), guarded twice: only the table owner has write privileges at all, and the append-only triggers allow just two shapes of change when a transaction-local switch is on (remove `staff_name` from a stored response; blank an audit row's detail). Manager e-mails stay in the audit log for accountability, to be covered by a retention rule in the legal drafts. | Correction and deletion duties (Privacy Act style requests) must not require breaking the custody history. | **Active in the repository; not applied to hosted databases.** |
| D-025 | Credential redesign (M2.2): Employee ID identifies, a separate PIN authenticates, first PIN via manager-issued one-time setup code. **Reverses D-008 and the owner's earlier "Employee ID as the PIN" choice**, as the approved programme required (a guessable ID must not be a secret). Deviations from the proposal D-P1, on purpose: the PIN hash is bound to organisation + Employee ID (not an internal person id) so the server can hash without a database lookup (fewer round trips); `staff` stays the facility assignment (custody and events keep their keys) and points to a new `people` row for the organisation-level identity; facility-wide lockout removed in favour of per-ID, per-ID-on-labels and per-source limits plus a facility alert. Self-service PIN change, kiosk cookie rotation (S-17) and pepper-version migration are deferred. | Fixes S-1, S-2, S-3 (label flooding and shared-tablet lockouts; single factor; unlock resetting the daily budget). | **Active in the repository; not applied to hosted databases.** |
| D-024 | Design system (M5.1): shared components in `components/ui/` built on the existing `.btn`/`.card`/`.field` classes so nothing visibly changes; tone colours defined once; live style guide at `/design-system` (public, `noindex`, listed as disallowed in robots). Palette left as is; aligning with the marketing palette is decided with the owner at M5.8. | Keeps one source for look and accessibility rules without a risky re-skin. | **Active.** |
| D-023 | RBAC (M2.1): roles `owner`, `org_admin`, `facility_manager`, `viewer`; the first two are organisation-wide, the others only reach facilities in `facility_grants`. One table, `role_permissions`, holds what each role may do. Existing `manager` members became `org_admin` (same powers as before). Only owners create or change owners and org_admins; nobody changes their own role. `platform_admin` stays out of this schema (separate table and route group, Phase 6). Interface hides what would be refused but the database is the enforcement. | Facility scope is needed before multi-facility; a data-driven matrix is testable and auditable; scoped RLS removes the per-row function call (T-5). | **Active in the repository; not applied to hosted databases.** |
| D-022 | Browser and accessibility tests use `@playwright/test` 1.63.0 and `@axe-core/playwright` 4.14.1 (dev only, pinned; `playwright-core` pinned with an npm override so only one copy installs). The staff pages run for real (production build) against a throw-away database on real Postgres through a tiny stand-in for Supabase's REST layer (`e2e/stack.mjs`, service-role calls to `public` functions only). | Staff flows are the product's core and need real browser checks for focus, timers and network failure; no cheaper tool gives that. Manager pages need real Supabase sign-in, so they wait for staging (M1.6). | **Active.** Dev-only; nothing ships to users. |

## Proposed decisions awaiting owner approval (see `docs/MASTER_ROADMAP.md` section 2)

| ID | Proposal |
| --- | --- |
| D-P1 | **Credential redesign.** `staff` becomes an organisation-level person with facility assignments; Employee ID (unique per organisation) identifies; a separate 6-digit PIN authenticates, hashed with the person's id as well as the facility (`HMAC(pepper, person_id:pin)`). First PIN is set through a manager-issued one-time setup code (never ID alone). Existing credentials migrate through a flagged "legacy" window that can only start PIN setup, never collect. Failure counters per person-and-source, per person (soft lock, auto-expiring, manager unlock), per source (credential stuffing); the facility-wide lock is removed and replaced by an alert. |
| D-P2 | **RBAC.** Roles: `owner`, `org_admin`, `facility_manager`, `viewer`, plus separate `platform_admin` (different table, different route group, MFA required). Facility-scoped grants live in the schema from Phase 2 so multi-facility (Phase 4) needs no re-migration. |
| D-P3 | **Repository visibility.** Recommend private for a commercial product (code is currently public). Owner decision; affects GitHub features and CI. |
| D-P4 | **Staging.** Create a separate Supabase staging project and a Vercel staging environment; run manager-flow browser tests against staging. Needs owner approval (cost / free-tier project limits). |
| D-P5 | **Scheduled jobs.** Database jobs (purges, outbox sweeps) via `pg_cron`; email-sending jobs via Vercel Cron calling a secret-protected route (needs a plan that allows frequent crons). |
| D-P6 | **Email.** One transactional provider (Resend recommended) with a verified sending domain; Supabase Auth also configured to send through it. Needs a domain from the owner. |
| D-P7 | **Billing model.** Stripe test mode only; plans stored in a `plans` table with configurable limits; prices are placeholders until the owner decides. **Staff operations (collect, return, transfer, fault) are never blocked by billing state**; billing restricts only growth and administration. Full design: `docs/BILLING_ARCHITECTURE.md`. |
| D-P9 | **Marketing integration contract adopted** (from `docs/MARKETING_BILLING_HANDOFF.md` on `feat/marketing-website`): plan keys `starter`, `professional`, `business`; intervals `monthly`, `annual`; one shared plan registry with prices in integer cents; server-resolved Stripe Price IDs; owner-only billing; optional validated, non-authoritative plan hint on sign-up. The marketing branch must not merge until MK-1 to MK-3 are fixed (`docs/MARKETING_REVIEW.md`). |
| D-P8 | **Condition photos.** Optional per-facility, off by default; private storage bucket, size/type limits, EXIF stripped, signed URLs, retention, in-app warning not to capture people or resident information. |

## D-039 Note redaction (3 Dec 2026)
Free-text notes sit in append-only tables, so a resident's name typed by mistake could not be fixed. Decision: add two narrow database functions (`redact_event_note`, `redact_inspection_note`, facility-manager permission `manage_assets`) that replace ONE note with a fixed phrase. The append-only triggers allow exactly that single-column change, only inside those functions (transaction-local switch) and only to the exact phrase; deletes and all other updates stay refused. The audit entry never repeats the removed text. Alternatives rejected: letting managers edit notes (breaks the record), operator-only SQL (slow, needs us in every case). Still open: stronger warning text and a pattern check.

## D-040 Moving items and archiving facilities (3 Dec 2026)
History rows are tied to the facility an item belongs to and are append-only, so "moving" the same record would mean weakening the ledger. Decision (owner approved "new sticker"): a move retires the item at the old facility and creates a new item with a new QR label at the destination, both with a history line naming the other facility. Managers need asset rights at both facilities. Archiving is for owners and administrators (`manage_facilities`), requires typing the facility name, and is effectively one-way: items are retired (a retired item cannot return), tablets switched off, staff deactivated at that facility only, inspections paused. Alternative rejected for now: re-pointing an asset's facility with its history (post-pilot, needs a ledger design change). Open: a read-only screen for archived facilities' history.

## D-041 Maintenance roles and jobs (4 Dec 2026)

Owner decisions: faults create repair jobs automatically (yes); coordinators can assign a job directly and any technician can also take an open job (yes); technicians are not required to use the authenticator code (no). Roles added: `maintenance_technician`, `maintenance_coordinator`, `auditor`, all facility-scoped through `facility_grants`. Technicians get no read access to staff, custody, history or audit tables: they see jobs only through `list_jobs`/`job_detail`, which return item name and QR code but nothing about people beyond the assignee's display name. Jobs are a new ledger-style pair (`jobs`, append-only `job_events`). Inspections are raised by the daily `sweep_jobs`, one open job per plan. Deferred: shift supervisor, equipment officer, external contractor roles; a Team screen for assigning roles; job e-mails.

## D-042 Operator sets up clients and stays their owner (4 Dec 2026)

Owner decisions: the platform operator (the product owner) sets up each client; the operator stays the `owner` of the client organisation (billing, and the only person who can create or change administrators); the client's person becomes `org_admin` and runs everything else, including staff roles through the Team screen. The administrator signs up first and the operator enters their e-mail, because there is no e-mail provider for invitations yet. `platform_create_client` (operator with authenticator code only) creates the organisation, first facility and both memberships, refuses an unknown e-mail, someone who already belongs to an organisation, the operator, and other operators, and writes the operator log and the client's admin log. **Consequence, accepted by the owner:** the operator can sign in to /manage and see and change a client's data. This is different from D-037 (operator view is counts-only); D-037 still describes the /platform page, but for clients set up this way the operator has full owner access. It is visible to the client (the operator appears as owner on their Team page and in their admin log). To do before real customers: say so plainly in the terms and privacy text and the customer agreement; consider a separate operator account per client or a "support access" switch later.

## D-043 Badge (NFC) sign-in is an optional extra that always needs the PIN (6 Dec 2026)

Owner decisions: staff may also sign in with NFC; the PIN stays required; each organisation's owner or administrator chooses whether to use it (per facility).

Design: a badge only says WHO is signing in, exactly like the Employee ID. It is turned into the Employee ID on the server (`resolve_badge`, service role only) and the existing PIN check, counters, blocks and audit then run unchanged. The number is stored only as `HMAC(pepper, 'badge:v1:<org>:<number>')`; managers cannot read it and the export removes it. Every failure looks the same, and guesses count toward the per-place limit. Switch lives on `facilities.badge_signin` (off by default), changed by `manage_facilities` (owner and administrators) and audited. Rejected: tap-only sign-in (a cloned card would be enough; reconsider only with a clear customer need and a lawyer's view), reading the card in the browser on iPhone (not possible), and storing the raw number (a card number is a credential).

Consequences: a USB card reader that types the number and presses Enter is the supported tablet route (works on any tablet); Android Chrome can read cards through Web NFC; iPhones use the typed or reader route. A site should use one reader model, because different readers can report the same card in different formats. Equipment NFC stickers are just the QR address on a sticker, with no new server code.

## D-044: Plan registry, per-facility entitlements and grants (6 Dec 2026)

Owner decisions: "your recommendations" on D-1 to D-4 of `docs/COMMERCIAL_REGISTER.md` (NFC sign-in Plus only for paying customers; grace 7 days; prices exclude GST; downgrades at period end, nothing deleted).

Design: plan keys stay `starter`, `professional`, `business`; display names become Essential, Standard, Plus (10, 30, 100 active assets per facility, unlimited staff). Prices are integer AUD cents ex GST (990/9900, 1990/19900, 3990/39900) with an append-only `plan_price_history`. Commercial numbers (grace days, trial days) live in `commercial_settings`. `features` carry a release status (roadmap, implemented, enabled) and only enabled features are ever granted. Each facility can have its own `facility_entitlements` row (its plan and interval); with no row it falls back to the organisation's billing plan, then to the free pilot, which keeps every feature and has no limits so existing behaviour is preserved. Owner-approved extras (`entitlement_grants`: extra assets or a temporary feature) need a reason and an end date within 400 days, can only be ended (never edited or deleted) and are audited in the operator log. Limits are checked under one advisory lock per organisation, so simultaneous inserts cannot pass the limit (proved on real Postgres); reactivating a retired item or moving an item into a facility counts as growth. Bulk asset registration and NFC sign-in are checked in the database, a downgrade stops badge sign-in at once (PIN sign-in is never affected), and a restricted subscription turns premium features off but never staff collect, return, transfer or fault reports. The plan catalogue function is not granted to the anonymous role (a standing test forbids it); the website reads it through the server.

Consequences: the old placeholder limits (50/250/1000 items, staff and tablet caps) are gone; the old 14-day grace is now 7. Nothing is connected to Stripe yet. Not applied anywhere beyond local tests.

## D-045: Customer activation (6 Dec 2026)

Owner instruction: automate customer activation end to end (signup, plan choice, trial or subscription, facility limits), aligned with ChatGPT's handoff on the website branch; no merge, deploy, production change or live Stripe.

Decisions: (1) No new customer gets the unlimited pilot. Self-service sign-up provisions a 30-day card-free trial on the chosen plan (Essential if none) in the same transaction as the organisation. Unlimited exists only as an explicit `pilot` row set by a platform operator with a reason; existing organisations are converted to approved pilots by one reviewed statement in the migration. (2) The plan hint is an allow-listed, expiring value stored with the account, never authority: the database validates plan and interval again. (3) Asset limits are always per facility; the old organisation-wide legacy path is removed. (4) A suspension is its own timestamp that no payment event can clear; only an operator lifts it. This replaces the earlier behaviour where a later `active` event overwrote `suspended`. (5) Stripe is called over plain HTTPS with form encoding (Checkout and Customer Portal sessions only), so no SDK dependency is added; live keys are refused unless the owner enables live explicitly. Price ids come from server settings only. (6) Returning from Checkout never activates; only the signed webhook does, and the dashboard shows "processing" meanwhile. (7) One trial per organisation; the checkout quantity is the facility count at the time.

Known gaps recorded rather than hidden: a facility added after purchase is not yet added to the Stripe quantity; deleting an organisation and signing up again gives a new trial; kiosk allowance, GST treatment and the trial-end policy (D-5) still await the owner.

## D-046: Guest staff access (6 Dec 2026)

Owner instruction: restricted staff access and guest staff management on the existing commercial branch.

Decisions: (1) Guests are ordinary people and staff rows with a category and one or more append-only access periods; no new credential type, so Employee ID, PIN and badge flows are reused unchanged. (2) Access is an allow-list of equipment categories and/or items; restricted equipment needs explicit authorisation. (3) Expiry is evaluated from the clock inside `perform_asset_action` and by a trigger on `custody`; no scheduled job. (4) After expiry or revocation the guest is return-only; a deactivated guest cannot sign in. (5) Maximum 90 days per period, 15 minutes minimum. (6) New role `shift_coordinator` (facility-scoped, `view` plus `manage_guests`) is the explicit delegation; adding or converting permanent staff keeps needing `manage_staff`. (7) Guest IDs are server-generated `G-XXXXXX`, never typed. (8) The access-ended alert names the guest, an exception to the no-names rule for alert mail, because it goes only to managers who can manage that guest and is not actionable otherwise. (9) Revocation never returns equipment; it cancels incoming hand-offers and alerts managers.

Not applied to staging or production.

## D-047: Equipment allocation and the dock backend (6 Dec 2026)

Owner instruction: smart phone allocation by role, manager-controlled phone registry, reservation engine, return reminders, Shift Readiness, Smart Exit and a vendor-independent backend interface for a future physical dock (ChatGPT owns the hardware). Job roles to be pre-loaded and categorised for aged care.

Decisions: (1) A phone's permanent asset id never changes; number, extension, name and description are editable and audited, and a replacement handset retires the old row and inherits allocation and compartment. (2) A phone with no allocation row is "unmanaged" and behaves exactly as before, so nothing changes until a manager configures it. (3) A reservation is a short claim, never custody; custody is written only by the existing collect path after a verified removal, so every existing rule and the exactly-once guarantee still apply. (4) Expiry is evaluated from the clock when anyone asks; no job is required. (5) The core action function was renamed and wrapped rather than rewritten; database triggers on custody are the backstop, so even a direct write cannot take a phone reserved for someone else. (6) Job roles are labels in their own tables with no privileges; 36 aged-care roles in 7 groups are installed per organisation on first use and managers can add their own. (7) Dedicated phones take precedence; if none is free only an explicit fallback pool is used, never a silent fall-through. (8) Hardware facts are nullable ("unknown") and never assumed. (9) The Platform Owner (operator) is not given phone configuration, to avoid weakening tenant isolation.

Assumptions needing owner confirmation: "Smart Exit" was undefined and is implemented as an end-of-shift check (see `docs/DOCK_ALLOCATION_INTERFACE.md`); employee return reminders are on-screen at sign-in because staff have no e-mail address.

Not applied to staging or production. No hardware, firmware or gateway exists; the gateway authentication scheme is deliberately left to the hardware design.


## D-048: Role-based phone allocation, dock safety and device identity (6 Dec 2026)

Owner instruction: random phones only for authorised PCA staff; everyone else gets an assigned phone set by a Manager or Owner; plus a hardening brief covering device identity, telemetry, held reservations, return verification, QR bypass, emergency custody, stations and role import.

Decisions: (1) **Reverses part of D-047**: the fallback pool for non-PCA staff is removed; if an assigned phone is unavailable they are told to contact their manager and a manager may authorise a temporary replacement. (2) `manage_allocation` is removed from `org_admin` (owner and granted facility managers only), treated as authorised by the brief for that one change. (3) Professional designation, acting responsibility (with compulsory expiry), employment category and admin permission are separate; "Team Leader" is an acting responsibility. (4) Controllers authenticate with a hashed secret and rising counter and never hold database credentials; the transport is left to the hardware design. (5) A reservation whose unlock may have run is held for verified hardware status or a manager, never auto-released. (6) Secured phones cannot be collected by manual QR; a separate audited manager emergency workflow exists. (7) Stations are a property of the kiosk; a manager temporary assignment is the approved cross-station route. (8) Role import never overwrites an existing designation.

Open for the owner: phones with no allocation row remain collectable by anyone ("unmanaged"); whether to close that in facilities that use allocation is undecided. The Platform Owner's phone-configuration access is not granted.

Migrations `20261231000100` to `20261231000600`: local only, not applied to staging or production.

## D-049: "Phones must be set up before use" and the dock manager screens (6 Dec 2026)

Owner instruction: after D-048 the owner said "go ahead" to the recommendations (apply to staging, close the unmanaged-phone gap, build the manager screens) and "also make manager screen as well".

Decisions: (1) **Closes the open item in D-048.** A per-facility switch `phones_require_setup`. When on, a phone that is phone-like (category "phone", has an extension, or sits in a dock) and has no allocation row cannot be collected by QR or kiosk (`phone_not_set_up`, "ask your manager"). Returns, hand-overs, manager actions and emergency custody are unaffected. Default **off for every existing facility** (no behaviour change for them); the first dock created at a facility switches it **on** for that facility. A Shift Readiness warning and the hardware page list the phones that are not set up. (2) An acting responsibility now always needs an end (within 90 days) through the older `dock_staff_role_assign` too; before, a blank end meant "no end". (3) The manager screens live on a new page, `/manage/equipment/hardware` (switch, docks with model and controller, handset types, stations, report freshness, emergency handover/return, designation and acting roles) and `/manage/staff/import/roles` (preview then apply). The fallback-pool choice was removed from the allocation form (the database still stores the column; the app passes none). The kiosk already names the dock and compartment for any reserved phone, including a manager-lent phone from another station. (4) Facility managers need the allocation grant for these pages; the Platform Owner still gets no phone configuration.

Applied to **staging only**. Production is untouched.


## D-050 (6 Dec 2026): secured docks stay secured; random-phone rule follows working capacity
**Context.** Launch security review found three real defects: revoking a controller made secured phones look unsecured (re-opening QR collection), an RN with a leftover PCA role could get random phones, and generic docks could hold mixed handset types. **Decision.** A dock's secured status belongs to the dock (`docks.secured_at`, set on first controller registration), cleared only by the audited `dock_unsecure`. Random eligibility: a current acting responsibility decides, otherwise every current designation must be PCA. A generic dock holds one handset type. **Why.** Revocation is the moment an attacker or fault is most likely; failing open there is the wrong default. **Open.** The "acting up" reading needs the owner's confirmation. Migration `20261231000800`.

## D-051 (6 Dec 2026): critical fixes: roles, private operator portal, payment before access, optional customer MFA
**Context.** The owner's brief "Critical Fixes, Security Improvements and Manager Experience" (8 issues). The audit found:
- the operator who set up a client was made the client's `owner`, so AssetTap staff and customer owners were the same role;
- there was no role for someone overseeing several facilities;
- the platform console was reached through the customer login;
- sign-up gave a 30-day free trial;
- every manager with `manage_facilities` was forced to use an authenticator, with no way to recover a lost one.

**Decisions.**
1. **Platform and customer ownership are separate.** Platform staff live only in `platform_admins`, with role `owner` (everything) or `service_admin` (customer contacts and MFA recovery only).
   - Setting up a client makes the client's administrator the organisation **owner**. The operator never becomes a member.
   - Platform staff accounts cannot create customer organisations, and cannot sign in through the customer login.
   - The UI label is now "Organisation owner".
2. **Regional manager** role (`regional_manager`): sees only the facilities granted to them, reads reports and audit, and adds or removes facility managers and viewers at those facilities. No billing, no role changes, never platform access.
3. **Private operator portal** at `/platform/login`, separate from `/login`:
   - stricter throttling;
   - accounts that are not platform staff are signed straight back out, with the same message as a wrong password, and the attempt is logged;
   - the authenticator is mandatory;
   - a fresh code (entered within the last 10 minutes) is required to change platform staff, decide MFA recovery and set up clients.

   The URL is not the protection. The database checks every call (`is_platform_staff`: listed + verified authenticator + aal2).
4. **No free trials, no unpaid access.** A new organisation is `incomplete` until Stripe confirms the first payment. Until then, every manager read and write is refused in the database except billing. The app sends the person to `/account/payment` with the required message.
   - Approved pilots and complimentary plans set by the platform owner keep working. Every existing organisation without a billing row becomes an approved pilot.
   - Old trial organisations (two on staging, none on production) now have to pay.
   - The operator's "start trial" control is refused.
   - Staff collect/return paths are untouched.
5. **Payment hardening.**
   - Earlier unfinished checkout links are expired before a new one is opened.
   - An event for a different subscription can never overwrite a paid one. A second paid subscription is recorded as `duplicate_subscription` for the operator.
   - Failed payments, refunds, disputes and completed checkouts are recorded.
   - An optional one-time setup fee (`STRIPE_PRICE_SETUP_FEE`) is charged only before first activation. **No amount has been approved, so none is configured.**
6. **Customer MFA is optional, recovery goes through a service administrator.**
   - Customer managers choose "Set up now" or "Set up later" and get a gentle reminder. They can turn it on or off in Account security.
   - Anyone who **has** an authenticator must still use it (database-enforced, unchanged).
   - Lost authenticator: the person files a request. An authorised service administrator calls back the number on file, records how identity was verified, and resets with a fresh code. The reset removes the authenticators, ends every session, forces re-enrolment, emails the person and is audited.
   - Platform staff authenticators are never reset this way (`docs/RUNBOOK_MFA_RECOVERY.md`).
7. **Duplicate sign-up.**
   - An email that is already confirmed gets the owner's exact message and links to log in or reset the password.
   - An unconfirmed email gets a fresh confirmation link.
   - Sign-up now asks for the full name, a phone number and the password twice. Name and phone are kept with the account so the owner can follow up from the operator portal's Customers page.
   - **Trade-off:** this reveals whether an email is registered. Accepted for a business product, limited by per-address and per-email throttling.
8. **Welcome page and seven-step checklist** at `/manage/welcome`, shown on the first visit after payment. Most steps tick themselves from real data.

**Migrations:** `20261231000900_access_payment_security.sql`, `20261231001000_onboarding_welcome.sql`. **Applied to staging only (6 Dec 2026)**; production untouched.

**Open:**
- the setup-fee amount;
- the email provider and DNS (`docs/EMAIL_SETUP.md`);
- reviewing the one staging operator account that still holds an `owner` membership (`platform_operator_memberships()` lists it; nothing is removed automatically);
- turning on Supabase "leaked password protection".

## D-052 (7 Dec 2026): new features: handover records, paused labels, plan changes and owner emails
**Context.** The owner's "New Features & Improvements" brief (7 items), on branch `dev/new-features`.

**Decisions.**
1. **Handover is its own append-only record** (`shift_handovers`, `handover_confirmations`, `handover_escalations`). One confirmation per side per handover, enforced by a unique index; each stores a snapshot of the equipment counts at that moment. Confirmation is open from 60 minutes before to 4 hours after the change.
2. **Tablet confirmation goes through `perform_asset_action`** (action `handover_confirm`) so it reuses the existing PIN check, rate limits and failure counters instead of a second sign-in path. Tablet confirmations are not written to `audit_log` (that table needs a signed-in manager); the confirmation row itself is the permanent record.
3. **Over-limit labels are paused, never deleted** (`assets.plan_disabled_at`). Paused items keep all history, cannot be collected, show a restriction message when scanned, and can always be returned. Which items stay active: the manager's choice first, then items currently out, then items already active, then oldest. Upgrading reactivates them with the same labels. The database refuses a reactivation that would exceed the limit.
4. **Every plan change is recorded once, in the database**, by a trigger on `org_billing` (`plan_changes`, append-only). This covers in-app changes, changes made in Stripe's portal and operator changes. Owner emails are queued in `owner_notices`, which has one row per change per owner address (unique), so retries never duplicate.
5. **Defect fixed (regression test first):** a plan change made in Stripe's customer portal did not change the plan in AssetTap, because the webhook read only metadata. The webhook now maps the subscription's price id to our configured plan first.
6. **In-app plan changes** run in this order: request (validated in the database) → Stripe subscription update (test mode; live needs `STRIPE_ALLOW_LIVE`) → apply → owner email. They are off in enquiry mode. No new prices were invented: the plans table's existing prices are used.
7. **Known limit:** the Vercel cron runs once a day, so handover reminder and escalation *emails* are not timely; the dashboard banners are live. A more frequent scheduler needs the owner's approval (may cost money).

Applied to **staging only**. Production is untouched.


## D-053 (7 Dec 2026): owner decisions for the platform expansion (Stage 0 answers)
1. **Prices confirmed (AUD, excluding GST, shown as "+GST"):** Essential $29/month + $99 setup (10 active items), Standard $49 + $199 (30), Professional $89 + $299 (100). Stored as configurable new price versions, not hard-coded. The display name "Professional" maps to the plan with 100 items; internal plan keys stay stable (`starter`, `professional`, `business`) so history is preserved.
2. **Existing customers keep their current price** (grandfathered) unless the owner chooses a controlled migration later.
3. **Scheduler:** Supabase `pg_cron` inside the database (no paid Vercel plan).
4. **NFC badges and smart docks** are labelled `pilot` in the feature catalogue, not `available`, and are not extended without separate approval.
5. Preview safety: branch-scoped Vercel Preview variables point `dev/new-features` at staging (verified 7 Dec). Stripe test keys (secret and webhook signing secret) are saved for that branch only. The Stripe key for the agent's own environment will be added as a network secret before Stage 1 in a fresh session.


## D-054 (7 Dec 2026): Stage 1 part 1, plan versions and Stripe prices (migration 20270101000100)
1. **Plan versions.** `plan_versions` holds every version of a plan (draft, scheduled, published, retired). Amounts, name and limit are frozen once scheduled or published; only the lifecycle moves. The `plans` row stays the current published version, so everything that reads it keeps working. Existing prices became version 1.
2. **D-053 prices are stored as DRAFTS.** Nothing changes for any customer until the owner creates the Stripe test prices and publishes from `/platform/pricing` (fresh authenticator code, reason, audited). Annual stays at 10 months of the monthly price (the old "2 months free" rule); the owner can edit it in the draft. Open question for the owner: the audit said annual would stay unpublished until switched on.
3. **Grandfathering.** `org_billing.plan_version` records the version a subscription started on. The webhook maps the subscription's price to our plan and version (portal prices first, settings as fallback). Existing subscribers stay on their Stripe price, so they keep their price.
4. **Limits are not yet grandfathered.** Item limits are read from the plans table for everyone, so publishing a version with a different limit is refused while customers pay on an older version. D-053 limits equal today's, so this does not block anything.
5. **Stripe products are explicit.** A real test-mode call showed a price created with an inline product becomes that product's default price and cannot be archived. So each plan gets one persistent Product (`stripe_products`), and prices attach to it. The one smoke-test product made while checking (`prod_VlU0npxpbmJPFt`) was archived.
6. **Test mode only.** Creating Stripe products and prices refuses any key that is not `sk_test_`, even if live billing were approved for checkout. Live prices need separate approval.
7. **Setup fee is per plan** (from the published version), waivable by the owner with a reason (audited), and shown on the payment screen as "+ GST". If a version has a fee but its price is missing, nothing is charged rather than using an older amount.
8. **Scheduled price changes** are published by the existing daily job (`plan_versions_activate_due`).
9. The stale `trial_days = 30` setting is now 0.

Known gaps (next Stage 1 parts): the plan-change revenue preview and history still price a grandfathered customer's current plan from the plans table (wrong after a publish); promotions; controlled customer migration; invoice and revenue view; refund and invoice webhooks.

## D-055 (7 Dec 2026): grandfathered price display (migration 20270101000200)
The plan-change preview and the recorded change history now price the "from" side at the version the subscription is on (`org_billing.plan_version`; none recorded means version 1, the original settings-priced subscription). The "to" side is the plan's current published price. Closes the D-054 gap on revenue preview; item limits are still not grandfathered. Seen failing first (4900 shown for a customer paying 1990), then passing.

## D-056 (7 Dec 2026): promotions (migration 20270101000300)
1. **Our database decides eligibility; Stripe applies the discount.** A promotion is created here (`pending`), mirrored to Stripe as a coupon plus promotion code by the server (test mode only), and becomes `active` only when both Stripe ids are recorded. Disabling is immediate here, then Stripe's code is switched off.
2. **Rules are frozen at creation** (percent or fixed amount, applies to plan / setup fee / both, once / N months / forever, use limit, expiry, plan restriction, private customer). Fix = disable and create a new one. Never deleted.
3. **Setup-fee-only and plan restrictions use Stripe `applies_to.products`**, which is why plans have persistent Stripe products (D-054). Creating a restricted promotion needs those products to exist first.
4. **Private offers** are tied to one customer; any other customer gets the same answer as for an unknown code. Used once per customer.
5. **Limits:** the use limit is also sent to Stripe, which is the hard stop for two customers using the last use at the same moment. Our own check is not atomic with the redemption, and a redemption Stripe already granted is always recorded.
6. This account's Stripe API needs `promotion[type]=coupon&promotion[coupon]=...` (the old `coupon=` is rejected), found with a throwaway coupon that was deleted afterwards.
7. **Checkout enforcement (done).** The customer enters a code on the payment form; the server asks `promotion_check` first and only an approved code is passed to Stripe (one specific promotion code, so Stripe's open code box is gone). Refusals use plain reasons (invalid, expired, unavailable, wrong plan). The paid checkout's webhook records the use through `record_promotion_redemption`; a transient failure makes Stripe retry, a refusal from the database itself does not.

## D-057 (7 Dec 2026): controlled migration to the newest price version (migration 20270101000400)
1. **Grandfathering ends only on purpose.** A customer stays on the version they signed up on until the platform owner moves them, one at a time, from `/platform/pricing`. No bulk move: each one needs a reason and a fresh authenticator code, and is audited (`plan_version_migration`, recorded when the move is requested).
2. **Order of work:** the database checks and audits (`platform_version_migrate_prepare`), the server changes the Stripe subscription to the target version's own price with proration, then the version is stamped here (`stamp_plan_version`). If the server stops after Stripe changed, the webhook stamps it, so the end state is the same. The Stripe call is idempotent per customer, plan and version.
3. **Never the settings fallback.** The move uses the database price of the target version only. The settings fallback is the old version-1 price and would silently move nobody. If the target has no Stripe price in this mode the move is refused.
4. **Known gap:** the audit entry says the move was requested; if Stripe then refuses, there is no separate "failed" entry (the server log has it, and the customer stays on the list).
5. Allowances already follow the plan's published version for everyone (only price is grandfathered), so a move changes price only.

## D-058 (7 Dec 2026): money record and revenue view (migration 20270101000500)
1. **An append-only money record** (`billing_payments`) holds paid invoices, failed payments and refunds taken from Stripe's webhook. Never updated or deleted by any role (privileges plus triggers). No foreign key: the record outlives a deleted customer. Test and live money are stored side by side and never mixed in a view.
2. **Only our own customers.** A paid or failed invoice needs our organisation id from the metadata we set. A refund names no organisation, so it is matched through the Stripe customer; anything else on the Stripe account is ignored (`not_ours`).
3. **Refunds are totals.** Stripe reports the running total refunded on a charge. We store only the new part, so repeated, replayed or out-of-order events never double count.
4. **Webhook behaviour:** idempotent on the event id; a database failure returns 500 so Stripe retries; a refusal written by the database itself (code P0001) does not.
5. **Revenue page** (`/platform/revenue`, platform owner only, each look audited): collected, refunded and failed this month (Sydney time) and over 30 days, and recent entries. Money includes GST. Monthly recurring revenue is before GST, uses each customer's own price version times their facilities, and ignores promotions.
6. **Known gaps:** disputes are noticed but not recorded as money; a refund of a one-off setup fee counts as a refund like any other; no per-customer invoice list or CSV export yet.

## D-059 (7 Dec 2026): feature catalogue (Stage 2 part 1, migration 20270102000100)
1. **Six states** for every feature: development, internal testing, pilot, available, deprecated, disabled. The old `release_status` column stays and is kept in step by a trigger (available, deprecated and pilot map to `enabled`; internal testing and disabled to `implemented`; development to `roadmap`), so every existing function, page and test is unchanged.
2. **The owner's split (7 Dec 2026):** the existing ten features stay Available; the two new Available entries are Shift handover and Shared tablet; Dock and Inspections are Pilot; Advanced analytics stays in Development. Hand-overs between people are the existing "Equipment exchange".
3. **Rules live in the database.** Only an Available feature can join a public plan; a non-public plan (custom, enterprise, pilot) can also take Pilot features; nothing else, ever. Existing rows are left alone (analytics is on three plans while in development, as before). A core feature cannot be removed from any plan.
4. **Core features** (returns, equipment history) can only be Available or Deprecated and are on for every facility whatever the plan or billing state. Security, tenant isolation and audit are not features at all, so they cannot be gated.
5. **Dependencies** are data (`feature_dependencies`). No loops; a feature cannot become Available before what it needs; a feature cannot be hidden while an Available one needs it; a plan with a feature must already have what it needs.
6. **Kill switch.** Disabled stops a feature for every customer at once and is always allowed (except core). Every state change is recorded in the append-only `feature_events` and the owner audit log, with a reason and a fresh authenticator code.
7. **Recorded, not gated.** Shift handover, Shared tablet, Dock and Inspections are in the catalogue but no function checks them yet, because gating them would take away what paying customers use today. Turning enforcement on for any of them is a separate owner decision. The enforcement point (`_require_feature`) is the same one Bulk import and NFC sign-in already use.
8. **Rollback:** forward-only. To undo on staging: set states back with the page; the new columns and tables are additive and harmless if unused.

## D-060 (7 Dec 2026): plan builder (Stage 2 part 2, migration 20270102000200)
1. **Owner builds private custom plans only.** A new plan is a copy of an existing one under the key `custom_<name>`. It is never public and never on the website. Public plans keep changing through plan versions (D-054), so existing customers keep their price.
2. **Create, rename, duplicate, archive, restore, reorder, preview.** Duplicate is create-from-copy. Archive is refused while customers are on the plan; an archived plan cannot be given to anyone (database trigger). Reorder applies to public plans and must list every public plan once. Preview shows exactly the public catalogue entry before anything is published.
3. **Features per plan** are set as a list. Core features stay on. What a feature needs must be ticked too. Features cannot be taken away while customers are on the plan. A public plan takes Available features only; a custom plan may also take Pilot ones (D-059).
4. **Limits cannot be lowered** on a custom plan while customers are on it.
5. **Known gaps:** a custom plan cannot be sold from the website, because the self-service plan keys are fixed in `lib/billing/plans.ts`; the owner gives it to a customer instead. Limits on public plans are still not grandfathered (D-054). New features are recorded, not gated (D-059 item 7).
6. **Every change** needs a recent authenticator code and writes the owner audit log. Rollback is forward-only: archive the plan.

## D-061 (7 Dec 2026): no-code templates, part 1 (Stage 3, migration 20270103000100)
1. **Forms are data, not code.** A template is a list of up to 40 fields of nine fixed types (short answer, long answer, number, yes/no, pass/fail, pick one, pick any, date, rating). Anything outside those rules is refused by the database, with a plain sentence.
2. **Conditional fields** ("show only if an earlier answer is X") can only look at a field ABOVE them and of a matching kind, so rules cannot loop. When answers are checked, a hidden field may not be answered and a shown required field must be.
3. **Versions.** One editable draft at a time; publishing freezes it and retires the one before. A published or retired version cannot be changed or deleted, even by a direct database write, so whatever uses a template later can store the exact version and history is never rewritten.
4. **Who.** Starter (global) templates: platform owner only, fresh authenticator code, audited. Facility templates: needs the new `manage_templates` permission (owner, org admin, facility manager) AND the `form_templates` feature for that facility. Viewers and other customers see nothing they should not; drafts are visible only to people who can edit.
5. **Feature state: Pilot.** `form_templates` is Pilot, so no public plan includes it; it is on the pilot plan and can be given to a custom plan or one facility. Putting it on Professional or Business is the owner's pricing decision (open).
6. **Starter set** (generic, never clinical): Equipment daily check, Radio check, Phone or tablet check, Key count, End of shift equipment check, Report a fault. Facilities copy one to adjust it.
7. **Not built yet in Stage 3:** fault categories and notification templates (part 2). Nothing reads templates yet; inspections and tasks (Stages 4 and 5) will.
8. **Rollback:** forward-only. Archive a template; the tables are additive.

## D-062 (7 Dec 2026): editable alert e-mail wording (Stage 3 part 2a, migration 20270103000200)
1. **Scope: five alert kinds** (overdue, overdue to owners, fault, inspection due, marked missing). Guest, handover and billing e-mails stay fixed in code. The platform owner edits the subject and opening text; there is no per-facility wording yet.
2. **Safe by construction.** Only {asset}, {facility}, {when} and {duration} may be used. Web links and e-mail addresses cannot be typed in, and the sender always adds the one real link and the footer itself, so wording cannot remove them or point people elsewhere. Facts come from the system and are cleaned of control characters.
3. **No override = identical e-mail to before** (checked by a test). If the wording cannot be read when the worker runs, e-mails still go out with the built-in text.
4. **Owner only**, fresh authenticator code, reason required, audited, every version kept in an append-only history. Reset goes back to the built-in wording.
5. **Not built:** fault categories (part 2b), per-facility wording, other languages.

## D-063 (7 Dec 2026): fault categories (Stage 3 part 2b, migration 20270103000300)
1. **A short owner-managed list** of problem kinds (starting with six: will not turn on, damaged, battery, screen, missing part, something else). Staff can tap one when reporting a fault. Optional: reporting with no category works exactly as before.
2. **Core staff action untouched.** The server writes the chosen category at the start of the note ("Battery problem: details", 200 characters at most). The label comes from the database, never from the browser; an unknown or switched-off category is dropped and the fault is still reported. If the list cannot be read, the fault is still reported.
3. **Never deleted, only switched off**, at most 12 on at a time, no links or e-mail addresses in names, key made once from the name.
4. **Owner only**, fresh authenticator code, reason required, audited, every change in an append-only history.
5. **Not built:** per-facility categories, reporting by category, other languages. Nothing is enforced; this is a convenience for staff.

## D-064 (7 Dec 2026): Smart Inspections, part 1: staff inspections with QR proof (Stage 4, migration 20270104000100)
1. **Built on what exists.** A maintenance plan (an inspection that repeats) can now be linked to a published inspection template. Nothing was replaced: manager-recorded inspections, due alerts and "block collection when overdue" work as before.
2. **Staff do it from the item's own QR label.** The label tells the server which item it is; the person signs in with their Employee ID and PIN. Wrong PINs count against the same limits and lock-outs as collecting an item. Guests whose access has ended cannot inspect. The run records `qr_verified`, set only when the item was found by its own label token in the request that started the inspection.
3. **Start and finish times come from the server clock.** Starting gives a one-time token (only its hash is stored) valid for 2 hours. Finishing twice records one run only. A newer template version published in between does not change a run already started: the run keeps the exact version it began with.
4. **Answers are checked by the same rules as the template engine** (D-061), so the browser can't send anything the template doesn't allow. A pass is refused if any pass/fail answer is "fail".
5. **Same effects as a manager's inspection.** Pass: the next due date moves on. Fail: the plan is due now and an available item becomes faulty, with the usual history entries (now showing which staff member). A `maintenance_records` row is written too, so existing pages keep working.
6. **Finished runs are append-only** (privileges plus triggers). Open starts are in a table no app role can read.
7. **Not in part 1:** photo evidence (part 2, needs private storage and a retention decision), integrity flags and supervisor verification (part 3), the pg_cron scheduler (Stage 5, when recurring tasks need it), badge sign-in for inspections.
8. **Open owner decision for part 2: photo retention.** Recommendation: keep evidence photos 12 months, then delete automatically, with a manager able to flag one to keep. A short period limits risk if a photo accidentally shows a person; 12 months covers a yearly audit.

## D-065 (7 Dec 2026): photo evidence for inspections (Stage 4 part 2, migration 20270104000200)
1. **Private bucket, no direct access for anyone.** Photos go in the `inspection-evidence` storage bucket (private, JPEG only, 3 MB limit). Staff have no accounts and managers are never given a storage link: the server uploads with its own key, and a manager sees a photo only through this site (`/manage/maintenance/photo/<id>`) after the database confirms they may view that facility. No storage policies were created on purpose, so the bucket is closed to the browser keys.
2. **Retention 12 months (owner's recommendation accepted).** Each photo records its delete date. The daily job (existing Vercel cron) deletes the file first and then marks the record, so a failure is retried next time. A manager can "keep" a photo (audited), and an unfinished upload is cleaned up after a day. The scheduler is the existing daily job; pg_cron is still planned for Stage 5.
3. **Privacy by design.** The browser re-encodes every photo as a plain JPEG at most 1600 pixels wide, which removes location and camera details; the server refuses any photo that still carries EXIF or XMP. On screen: "Photograph the equipment only. Do not include residents, faces or name labels." Staff-facing only; a manager can delete nothing early, but can stop "keeping" a photo, which then follows the 12-month rule.
4. **Limits.** Up to 5 photos per inspection, each under 3 MB, no repeat of the same file in one inspection. The one-time inspection token (2 hours) is the only credential for uploading.
5. **"Photo required" is a per-inspection setting** (default off). With it on, an inspection cannot be finished without at least one confirmed photo.
6. **For part 3:** the file's SHA-256 (trusted, computed by the server) and a small look-alike fingerprint (computed in the browser, so advisory only) are stored, so a reused photo can be flagged for a manager to review. Nothing is flagged yet.
7. **Not built:** photo evidence on other kinds of forms (Stage 5 tasks), per-plan retention periods, deleting a photo early on request, a storage-cost limit per customer.
8. **Photos are not yet a gated feature.** Like other Stage 2–4 additions they are recorded as available to every plan; the owner can decide later whether to make them a paid feature.

## D-066 (7 Dec 2026): integrity flags and supervisor verification (Stage 4 part 3, migration 20270104000300)
1. **Flags are review items, never penalties.** After each staff inspection the database checks six simple rules and, if one trips, makes a review item for a manager. Nothing is blocked, no one is marked down, no score is kept. The wording on screen says so. A problem inside the checks never stops an inspection being recorded.
2. **The six rules (fixed thresholds for now):** finished too fast (under 3 seconds per answer, minimum 10 seconds); same answers as the last two runs of the same inspection by the same person; three or more inspections finished by one person within 5 minutes; more than an hour between start and finish; a failed inspection with no photo; a reused photo (the exact same file as any earlier photo in the facility, or one that looks nearly identical to a photo of a DIFFERENT item).
3. **Honest limits.** The "looks nearly identical" fingerprint is made in the browser, so it is a hint, not proof; the exact-file check is made by the server and is reliable. Photos of the same item taken the same way are normal, so near-matches only count across different items. "QR mismatch" is not built because staff inspections can only start from the item's own label, so it cannot happen yet. Thresholds are constants in the database function; per-facility settings can come later.
4. **Managers resolve each item with a note** (5 to 300 characters). A resolved item stays on record (append-only: it can be resolved once, never reworded or deleted).
5. **Supervisor verification** is a manager's decision on a finished inspection: verified, or not accepted with a reason. One decision per inspection, append-only, audited. It records the decision only. It does not change the item or the inspection; the manager raises a job if something needs fixing.
6. **No new permission was created.** Resolving and verifying use the existing manage_assets or manage_jobs permissions. A dedicated "supervisor" permission would be an access-control change and needs the owner's approval first.
7. **Not built:** notifications when an item is raised, a trends report per person (deliberately left out until the owner decides how it should be used), per-facility thresholds.

## D-067 (7 Dec 2026): recurring task schedules and repeatable generation (Stage 5 part 1, migrations 20270105000100 and 20270105000200)
- **Model.** `task_schedules` (every shift, or at set times, on chosen weekdays, optional task template), `task_occurrences` (unique on schedule + occurrence key, so generating twice never doubles), `task_events` (append-only: created, missed, skipped). Closed to every app role; managers read through row-level security; writes only through `security definer` functions.
- **Generation.** `generate_task_occurrences(now)` is service-role only. It creates occurrences starting within 12 hours (plus an overnight one still running), never for a time that ended before the schedule existed, and marks open ones past due as missed. Shifts come from `_shift_instances`, timed tasks use the facility time zone, so overnight shifts and daylight-saving changes are handled in the database (tested: a 9-hour and a 7-hour night shift, no duplicate or missing day).
- **Scheduler.** `pg_cron` every 15 minutes, installed by migration 20270105000200 only where the extension exists (so tests and other environments are unaffected). No paid Vercel cron needed (follows D-053).
- **Permissions.** Reuses `manage_assets` / `manage_jobs`, same as inspections. No new permission (access-control change needs owner approval). Audit reuses `maintenance_plan_changed` with a clear detail line.
- **Not gated.** Schedules are not tied to a plan feature yet; attaching a template needs the existing `form_templates` feature.
- **Still to do.** Part 2: staff see, claim and complete tasks (ID + PIN, row lock). Part 3: reminders and escalation through the existing outbox.

## D-068 (7 Dec 2026): staff see, claim and complete recurring tasks (Stage 5 part 2, migration 20270105000300)
- **Who and where.** No accounts. The place is a kiosk tablet (device cookie, checked by the server) or any item's QR label in the facility; the person signs in with Employee ID + PIN in the same call, using the same sign-in counters and lock-out as collecting an item. Pages: `/kiosk/tasks` and `/a/<label>/tasks`; a "Tasks to do" link appears on the tablet and label pages only when something is open.
- **Claiming.** Row lock plus status check, so two people never both take a task. A claim lapses after 2 hours so a forgotten claim never blocks the work. Only the holder can release. Claiming is optional: anyone can complete an unclaimed task.
- **Completing.** One transaction, repeatable (a double tap returns the same answer, records nothing more). A task just marked missed can still be completed and is recorded as late, because the scheduler runs every 15 minutes. If the task has a form, answers are checked against the published version and stored; if not, none are stored. Skipped tasks cannot be completed.
- **Records.** `task_completions` (append-only, one per task) and new `task_events` kinds: claimed, released, completed (with the person). Managers read them through row-level security; no app role can write them.
- **Not done.** Badge/NFC sign-in for tasks; photos on tasks; a manager screen listing who completed what (the data is recorded); notifications (part 3).
- **Testing limit.** Real two-connection concurrency could not be run here (no local Postgres server). The lock is the same pattern as collecting an item.

## D-069 (7 Dec 2026): manager alerts for recurring tasks (Stage 5 part 3, migration 20270105000400)
- **Who is told.** Staff have no e-mail addresses, so alerts go to managers through the existing outbox (owners, administrators and facility managers granted the facility; owners only for escalation). Nothing is sent to staff.
- **Opt-in per schedule** so a facility is never flooded: a heads-up if nobody has started a task a chosen number of minutes (5 minutes to 8 hours) before it is due, and an alert when it is missed. A missed task still not done after the facility's existing escalation time (default 2 hours) goes to owners only. All respect the facility's existing "alerts on" switch.
- **Safe to repeat.** `task_sweep` queues each alert once per person (de-duplication key) however often it runs, only looks at tasks that fell due in the last 24 hours, and carries no staff names, notes or answers. It also catches a task that is past due before the scheduler has marked it missed.
- **Timing.** The sweep runs every 15 minutes in the database (`pg_cron`), so alerts are queued promptly. Delivery still depends on the existing e-mail job, which is a daily Vercel cron (and no e-mail provider is connected yet), so an alert can reach a manager up to a day late until delivery is made more frequent. Owner decision needed (see PROGRESS).
- **Not done.** Per-person on/off for task alerts (the same gap exists for handover alerts); editable wording for these three e-mails; a single combined "Inspections and tasks" menu entry (tasks has its own menu entry).

## D-070 (7 Dec 2026): quarantine and approved return to service (Stage 6 part 1, migration 20270106000100)
- **Owner decision taken on the recommendation:** who may approve return to service. No new permission. Approval needs the existing `manage_assets` permission (owners, administrators, facility managers). Severity adds rules instead: minor needs a written note; major and safety also need a finished repair job or a passing inspection since the quarantine began; safety also needs a second person (the person who placed it cannot approve it unless they are an owner or administrator). A dedicated supervisor permission would be an access-control change and is left for the owner to decide later.
- **How it blocks.** A quarantined item is held as `faulty`, so every existing check (staff, tablet, dock, guests) already refuses collection and returns still always work. A trigger on `assets` is the single choke point: anything that tries to make a held item `available` (a return of an item that was out when held, marking a fault resolved, finishing a repair job, the dock) leaves it `faulty` and records "still in quarantine" in its history. Only `release_asset_hold` lets it through.
- **Loophole closed.** Marking a fault resolved auto-closes the repair job with the note "Fault marked resolved"; that does not count as repair evidence.
- **Records.** `asset_holds` is closed to every app role and can never be deleted; the only change allowed is open to released, once. New history events `quarantined` and `returned_to_service`; new audit actions `asset_hold_placed` / `asset_hold_released`. Placing a hold raises a repair job (urgent for major and safety) unless one is already open.
- **Page.** `/manage/quarantine` (place, list, approve, recent approvals).
- **Not done yet (part 2).** Service, calibration and warranty dates; severity on staff fault reports; a notification when something is quarantined; a quarantine count on the live board.

## D-071 (7 Dec 2026): service and calibration plans, warranty dates, quarantine alert (Stage 6 part 2, migration 20270106000200)
- **Service and calibration reuse inspection plans.** A plan now has a type (inspection, service, calibration). Due dates, alerts, the "blocks collection when overdue" option and the staff form all work as before, so nothing new to learn or break. Default is inspection, so existing plans are unchanged.
- **Warranty** is an end date on the item, set by managers with the existing asset permission and shown on `/manage/maintenance` with an "ends within 90 days" badge. It is information only: no alert yet, and it never blocks anything.
- **Quarantine alert.** A major or safety quarantine e-mails owners, administrators and facility managers once each, through the existing outbox and the facility's existing alerts switch. Minor ones stay quiet. No notes or names in the e-mail. Delivery has the same timing limit as every other alert (see D-069).
- **Board.** The live board shows a banner with the number of quarantined items and a link.
- **Not done.** Severity chosen by staff when they report a fault (staff fault categories from D-063 already show a kind of problem; the quarantine severity is set by a manager); warranty expiry e-mails; per-person on/off for the quarantine e-mail.

## D-072 (7 Dec 2026): operations report (Stage 7 part 1, migration 20270107000100)
- **One read-only report per facility and date range** at `/manage/reports/operations` (link from `/manage/reports`), with a CSV download. It covers staff inspections and manager records, recurring tasks (on-time share, missed, skipped, per schedule), quarantine (placed, released, in quarantine now, average hours held) and repair jobs.
- **Safe by design.** One database function (`operations_report`), view permission only, the facility's own data only, range limited to 400 days. It counts things; it shows no staff or manager names and does not rank people. No new permission and no new table.
- **Not built (needs owner approval, it changes who can see what):** organisation-wide aggregates for owners across facilities, and the audited "break-glass" detail access described in the audit. Recommended as a separate part.
- **Not done.** Charts, filters by item or plan, scheduled e-mailed reports, PDF export.

## D-073 (7 Dec 2026): organisation-wide operations totals (Stage 7 part 2, migration 20270107000200)
- **Owner-approved.** `/manage/reports/all-facilities` (and CSV) shows the operations report for every active facility side by side, with a total. Each facility's days follow its own time zone.
- **No access-control change.** Only owners and administrators can open it: the same people who already see every facility on "All facilities". Facility managers, viewers and other organisations are refused by the database. It reuses `operations_report` per facility, so it counts only and carries no names.
- **Not built: audited "break-glass" detail access.** The audit's idea of an owner opening individual records across facilities is a separate access-control decision and stays unbuilt until the owner approves its design.

## D-074 (7 Dec 2026): plan gating for the Stage 5 to 7 features, owner "Extra access" console (migration 20270108000100)
- **Owner-approved** (owner: Essential gets some features, the biggest plan everything, decided by checkbox in the owner portal, plus temporary extra access for a customer worth keeping).
- Five features added to the catalogue and ticked on **every** plan: recurring tasks, quarantine, service/calibration/warranty, operations report, all-facilities report. **Nothing changes for any customer until the owner unticks a box at `/platform/plans`.** The exact split is the owner's call.
- Enforced in the database, not just the screens: existing functions renamed to `_<name>_impl` (closed to every role) and wrapped by same-signature functions that check the plan first. Locked manager actions fail with "X is not included in your Y plan" and the app shows a friendly "upgrade" notice. Staff sites with tasks locked simply show no tasks; the scheduled jobs skip them. Pilot facilities keep everything.
- Never gated: collecting and returning, releasing from quarantine, pausing a schedule, clearing a warranty date, setting a plan back to "inspection". People can always get out of a locked state.
- New owner page `/platform/grants` ("Extra access"): give one facility a feature or extra items until a date, with a reason (5 to 300 characters), end early, list of active grants. Needs a fresh authenticator code; every grant is recorded; it switches itself off at the end date (up to 400 days).
- Not gated (already live, owner decision): inspections, form templates, dock. The public plan catalogue lists the five new features on every plan until the owner unticks them.

## D-075 (8 Dec 2026): honest starting split and an "Included in every plan" bar (migration 20270108000200)
- **Owner request:** the website must not promise everything on every plan; the owner wants one place to set what every plan gets, shown on the website, with a self-subscriber getting what they were shown, and the owner free to change things when setting up a customer.
- **Corrects D-074:** the five new features no longer start on every plan. Starting split: Essential = recurring tasks only; Professional = + quarantine and operations report; Business and Enterprise = all five; pilot keeps everything. (That migration had only run on staging.) The owner can change any of it.
- New bar at the top of `/platform/plans`: tick what every public plan gets. It writes the same plan lists the website reads, so website and entitlements cannot disagree. Needs a fresh authenticator code and a reason; unticking is refused while customers are on a plan that has the feature.
- Existing rule kept: a feature cannot be taken off a plan customers are on, so a customer never loses what they were shown when they subscribed. Features added to a plan do reach existing customers on it.
- Per-customer changes at setup stay as they were: give the customer a private custom plan, or a time-limited grant on `/platform/grants`.

## D-076 (8 Dec 2026): personal alert preferences for every kind, mandatory safety quarantines, warranty reminders (migration 20270109000100)
- Personal choices now cover: overdue, missing, fault, handover, task, inspection and maintenance, major quarantine, warranty. They only choose which alerts a person already qualifies for; role, facility grant and the facility's alerts switch still decide who qualifies. A personal choice never widens who is notified.
- **Safety quarantines ignore personal choices** (mandatory); major ones follow the quarantine switch. Behaviour change worth knowing: automatic "missing" alerts used the "overdue" switch and now have their own, so someone who had switched overdue off will now receive missing alerts until they switch that off too.
- Warranty reminder: 30 days ahead, fixed (not yet configurable per facility), once per item, date and person, retired items skipped. A warranty ending never changes an item's status.
- Inspection deadlines and maintenance deadlines share one switch (they are the same plan records).

## D-077 (8 Dec 2026): ten editable alert e-mails with a no-send preview (migration 20270109000200)
- The platform owner can now also change the wording of the task reminder, missed task, task escalation, quarantine and warranty e-mails. One new approved placeholder: `{task}`. Rules unchanged: no typed links or e-mail addresses, one real link and the footer always added by AssetTap, every change needs a fresh authenticator code and a reason and is recorded.
- "Preview without saving" renders the wording with invented example facts through the same code that builds real e-mails. It saves nothing and sends nothing. The preview's rules are a TypeScript copy of the database rules and a test keeps the two in step; the database stays the authority.

## D-078 (8 Dec 2026): staff fault severity and mandatory safety-concern alert (migration 20270109000300)
- Staff choose Minor, Major or Possible safety concern when reporting a fault. The wording is built on the server; a possible safety concern e-mails every eligible manager at once, ignores personal fault-alert choices and cannot be reworded by custom templates.
- **Decision for the owner (default chosen: no):** should a possible safety concern also quarantine the item automatically? I did not do this, because a mistaken tap would lock equipment and quarantine currently needs a manager. The item is already unavailable once any fault is reported.

## D-079 (8 Dec 2026): Reports PDF is the browser print, job pop-ups capped at two
Reports get "Print or save as PDF" through the browser print dialog with print CSS instead of a PDF library (no new dependency, no new external service). Job pop-ups on phones are compact and capped at two with a "more waiting" link so they cannot cover the page; the full list stays in Jobs. Consequence: PDF layout depends on the browser; revisit only if a customer needs generated PDFs.

## D-080 (8 Dec 2026): Owner control: order of evaluation, organisation overrides, wider audit
(1) A disabled or unreleased feature is now off for everyone including the pilot plan (before, pilot organisations kept it: the kill switch had a hole). (2) Organisation-level allow/block overrides sit above plans and facility grants; block beats everything except core features; allow never beats a billing block. (3) The audit action list is now a name pattern instead of a fixed list, because every stage had to edit it; the table is only written by owner-checked functions. (4) Previous and new values are recorded by wrapping four existing change functions. (5) Support notes are append-only and plain text; the page warns against personal details. No impersonation was added.

## D-081 (8 Dec 2026): Notification centre reads the outbox; daily job steps are isolated
The in-app centre shows each person's own queued alerts rather than a second store, so personal opt-outs, owner wording and the safety rule apply identically to every channel. The daily job no longer stops at the first failure: steps run in order, each with a timeout, and the outcome of every step is recorded. Consequence: an unread alert only exists if the person's preferences queued it, and outbox rows are purged after the retention period, so the centre shows at most 30 days. No SMS provider exists or is planned.

## D-082 (8 Dec 2026): Redirect targets in one helper
The two copies of the post-sign-in redirect pattern are replaced by `lib/safe-next.ts` so the rule exists once and is tested against crafted values. No behaviour change for valid targets.

## D-083 Emergency controls fail open and never touch returns (8 Dec 2026)
Three switches live in `system_controls` (maintenance, pause sign-ups, optional features off) plus revoke-manager-sessions. Owner role, fresh authenticator code and reason are required, and each change is audited and kept in an append-only list. The proxy reads the status with the server key, caches it for 10 s, and treats an unreachable database as "normal running" so a database fault cannot lock everyone out. Staff scan, collect and return routes are not behind the proxy matcher and core features ignore the optional-features switch. Monitoring that needs an outside service (uptime, errors, e-mail, backups, Stripe) is shown as "Not configured" rather than guessed. RPO 1 h needs paid point-in-time recovery: left as an owner decision.

## D-084 Grouped manager menu from one tested function (8 Dec 2026)
The flat 20-link manager bar became seven groups built by `lib/manage-nav.ts`, so permission filtering and "no link lost" are unit-tested. Large screens get a side column, small screens a Menu button (`<details>`, no script). No pixel-snapshot baselines were added because they differ across machines; structural checks at six widths are used instead.

## D-085 Development freeze after Stage 11 (8 Dec 2026)
No further features. Only verified defects, security issues, failed acceptance criteria or approved launch blockers. Next milestone: production activation and controlled pilot, owner-led per `docs/PRODUCTION_ACTIVATION_PLAYBOOK.md`. Firefox and WebKit are opt-in in the Playwright config because the build sandbox cannot download them.

## D-086 (9 Dec 2026): shift policy is explicit; new facilities default to end-of-shift

Context: with the end-of-shift rule, a collection when no shift was running silently used a fixed number of hours, which contradicted the configured policy; hours were mandatory even for shift rules; early collection had no allowance.
Decision: two explicit per-facility settings, `early_collect_minutes` (new facilities 15, existing 0) and `out_of_shift_policy` (`block` for new facilities, `fixed_hours` for every existing one so nothing changes). Facilities created by the product start on end-of-shift with AM, PM and Night shifts. Direct database inserts keep the old column defaults so imports and tests are unaffected. A refused collection returns the plain staff message code `no_shift_running`; returns are never blocked.
Reversal path: set the policy back to `fixed_hours` per facility (audited). The migration is additive.

## D-087 (9 Dec 2026): one public catalogue projection, ten-second freshness

Context: the portal preview, the public API and the website each described a plan slightly differently; scheduled prices waited for the daily job; the website rejected unlimited plans and required exactly three.
Decision: one database projection feeds the public catalogue and the portal preview; the API applies due versions and caches for at most 10 seconds; the contract (`docs/CATALOGUE_CONTRACT.md`) allows one to three self-service plans and null as unlimited. No new plan types.

## D-088 (10 Dec 2026): staff passkeys on personal phones, as database sessions

Context: staff on their own phones type an Employee ID and a 6-digit PIN on every scan. The owner asked for an optional passkey (fingerprint, face or screen lock) that opens the existing Collect or Return screen, keeping Employee ID and PIN as the fallback and leaving the shared tablet sign-in alone.

Decision (migration `20270112000100_staff_passkeys.sql`, `lib/staff-passkeys.ts`, `app/a/[token]/passkey-actions.ts`, contract in `docs/TEAM_HANDOFF.md`):
- **Only the public credential is stored** (credential id and public key). The private key and the biometric stay on the phone. The user handle is a random value, not the Employee ID.
- **Adding a passkey needs Employee ID + PIN, never a passkey session.** Someone holding an unlocked phone with a live passkey session cannot add their own authenticator. At most 5 working passkeys per person.
- **A passkey sign-in is a short database session, not a copy of the PIN.** A successful sign-in creates a 10-minute session for ONE label. The browser holds a random token; the database stores only its SHA-256. The session runs the real `perform_asset_action` inside the database using the person's stored PIN hash, which never leaves the database. Guest access rules, shifts, due times, idempotency and the ledger therefore behave exactly as for a PIN sign-in, and a deadline or rule change in one place cannot drift from the other.
- **The library checks the cryptography; the database decides everything else.** `@simplewebauthn/server` 14.2.0 (MIT, Node 22, 0 known vulnerabilities, installed with `--save-exact`; the only new dependency, justified because hand-rolled WebAuthn verification is exactly the kind of code that should not be written here) verifies challenge, origin, relying party, signature and user verification. Challenges are single use, last 2 minutes and are burned BEFORE verification, so a failed attempt cannot be retried. The library's own counter check is skipped on purpose: the database owns the counter policy, rejects a counter that does not advance and switches that credential off (a copied key). The signature is still verified first, so nobody without the private key can trigger that.
- **Revocation is immediate and automatic.** A person's passkeys end when they stop being active staff anywhere, when their PIN is reset or changed, or when their Employee ID is removed (erasure). A manager with the staff permission can switch off one passkey or all of them (audited as `staff_passkeys_revoked`); staff can remove their own. Revoking also ends any open session. Reactivating a person or setting a new PIN does not bring old passkeys back.
- **Failures share the PIN rate limiter** (same table, same limits, a separate subject so a flood cannot lock a person out of PIN sign-in from elsewhere). Unknown, revoked, other-facility and departed credentials all return the same message.
- **Off by default.** `STAFF_PASSKEYS_ENABLED=1` switches it on; the relying-party id and origins come from `APP_URL` (override with `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS`); an address that is not https (localhost excepted) or does not match turns the feature off rather than guessing. Production deployment needs the owner's separate approval.

Residual risks and limits (documented, not hidden):
1. **A passkey is tied to the site name.** Changing the production host later makes existing passkeys stop working; staff then use Employee ID and PIN and add a passkey again.
2. **PIN guessing can briefly block passkey use.** The scanned-label sign-in shares the facility's limiter, so an attacker who deliberately fails PINs for a person can temporarily stop passkey sign-in at that facility from the same source. PIN sign-in is subject to the same limit. Nothing is exposed; it is a nuisance. Managers can clear lockouts as today.
3. **Inspections and tasks still ask for the PIN in this version.** Only collect, return, fault, hand-over and look-up use a passkey session.
4. **Synced passkeys** (iCloud Keychain, a password manager) are allowed and recorded as such; they follow the person's phone account. A manager can switch them off per person. Whether to forbid synced passkeys is an owner policy choice, not a technical limit.
5. **Registration challenge is not bound to the network address** (phones change networks mid-prompt). It is protected by being unguessable, single use, label-bound and 2 minutes long.
6. **Manager revocation is person-wide**, because a passkey belongs to the person, not one facility.
7. **Verified here:** unit and database tests, real Postgres rehearsal, a virtual phone with real signatures. **Not verified here:** a real phone or browser, and no real staging browser journey (the sandbox cannot reach the staging site). Physical-device testing is listed in the owner register.

Reversal path: set `STAFF_PASSKEYS_ENABLED` empty. Every passkey screen and action refuses, PIN sign-in is untouched, and the tables stay (additive migration).


## D-089 (10 Dec 2026): Stripe price settings are named after the plans customers see

**Decision.** The six server settings that hold each plan's Stripe price id are now `STRIPE_PRICE_ESSENTIAL_*`, `STRIPE_PRICE_STANDARD_*` and `STRIPE_PRICE_PLUS_*` (each `_MONTHLY` and `_ANNUAL`), matching the names on the pricing page and in Stripe. The earlier names (`STRIPE_PRICE_STARTER_*`, `_PROFESSIONAL_*`, `_BUSINESS_*`) are still read as a fallback, and the new name wins if both are set. A site configured the old way keeps working with no change, so renaming the rows in Vercel is optional and needs only a redeploy.

**Not changed.** The internal plan keys `starter`, `professional` and `business` stay as they are. They are stored in the database, in plan versions, entitlements and sign-up links (`signup?plan=starter`), and appear in about 44 files; renaming them would be a risky data change with no customer benefit, because customers never see them.

**Mapping.** starter = Essential, professional = Standard, business = Plus.

**Verified.** Unit tests cover the new names, the old-name fallback, new-name precedence, empty values, price-to-plan lookup from either name, and checkout switching on with all new, all old or a mix. No database change.


## D-090 (10 Dec 2026): the pricing page is built with its prices, refreshed every ten seconds

**Decision.** The pricing page builds the public plan catalogue on the server and sends it with the page (`revalidate = 10`), instead of showing "Loading" and waiting for the browser to call `/api/plans`. `/api/plans` keeps its contract and its `s-maxage=10`. The browser still re-checks after load, so the "published price visible within about ten seconds" rule from D-087 holds. If the server cannot read the catalogue the page falls back to the old browser load.

**Measured.** From the sandbox the page itself answered in 0.2 to 0.7 s, and a cold `/api/plans` took 1.5 s against 0.15 s warm. These are single measurements from outside Australia, not a load test. The change removes the second round trip from the first view; a real before-and-after from an Australian device is still worth doing.


## D-091 (10 Dec 2026): upgrades are charged immediately and refused if the payment fails; gentle upgrade prompts

**Why.** The owner wants more upgrade prompts in the manager portal (a sidebar chip, a small plan tag on features a bigger plan adds, "Upgrade now" straight to payment) and wants an upgrade to charge only the difference for the days left. Stripe already prorates a plan change, but the code asked for the proration to go on the **next invoice** and unlocked the new plan at once. Checked against Stripe test mode with scratch customers (deleted afterwards): with `create_prorations` an upgrade created no invoice, and the credit (-$9.90) and charge (+$19.90) stayed as pending items until the next renewal. On an annual plan that is a year of the bigger plan unpaid.

**Decision.**
1. An **upgrade** (the new plan ranks higher) now sends `proration_behavior=always_invoice` and `payment_behavior=error_if_incomplete`. Stripe invoices the prorated difference immediately and refuses the change if the card fails; the app then changes nothing (`provider_error`), so nothing is unlocked unpaid. Verified: good card, a $10.00 `subscription_update` invoice paid at once; failing card, `card_declined`, subscription still on the old price, no invoice.
2. A **downgrade or same-level change** keeps `create_prorations` (credit on the next invoice). The direction comes from the database (`plan_change_preview`), never from the browser; if it cannot be worked out nothing is sent to Stripe.
3. **"Due today" comes from Stripe's own invoice preview** (`invoices/create_preview`, read-only), never from our arithmetic, so the amount shown is the amount charged. Real example: Standard annual to Plus annual a few hours in showed credit $198.98, charge $398.97, **$199.99 due today**, renewing on the original date.
4. `upgrade_options(facility)` (migration `20270113000100_upgrade_prompts.sql`) tells the pages what is locked and the cheapest plan that unlocks each feature. Only features that are built and switched on, and that a higher public plan includes, are listed, so nothing unbuilt is advertised and a restricted (unpaid) account is never upsold. Any manager who can see the facility may call it.
5. A manager who cannot change the plan can **ask**: `upgrade_request_create` records and audits the request (limits: once per thing per person per 7 days, ten a day). Owners read them with `upgrade_requests_list`. **No e-mail is sent yet**; it follows the e-mail provider choice (M-05/M-06). The table is not made append-only by trigger, because a trigger would block deleting an organisation; privileges are revoked from every app role and the audit log keeps the permanent record.

**Known limit (U-01 in the owner register).** A card that needs 3D Secure authentication cannot be authenticated inside this flow, so Stripe refuses the upgrade and the customer sees the "card declined" message; nothing is charged or unlocked. Before live payments, route such upgrades through Stripe Checkout or the billing portal. Test cards used here do not need authentication, so this has not been exercised.

**Not changed.** What each plan includes, prices, who may do what, returns and every safety function. Rejected: leaving proration on the next invoice (free upgrades), our own proration arithmetic (could differ from the charge), and a big pop-up for upgrades (the owner asked for none).

**Verified.** 21 database tests (permissions, locked lists against an independent query, grants, restricted accounts, usage warnings, requests, rate limit, organisation deletion with requests present), 16 new unit tests (Stripe parsing, request shape, the charge-now rule per direction, a declined card, wrappers), real Stripe test-mode runs, the production-upgrade rehearsal (108 of 108), and staging after applying the migration. **Not verified:** the full upgrade through the signed-in app on staging (waits on the change-page copy, Codex item 2), 3D Secure cards, a real e-mail to the owner.


## D-092 (10 Dec 2026): new dependency `markdown-to-jsx`; passkey follow-ups from the screens

**Dependency (recorded after the fact; Codex added it for the legal pages).** `markdown-to-jsx` 7.7.17 draws `docs/legal/*.md` on `/terms` and `/privacy`. It is used with `disableParsingRawHTML: true`, reads only our own files (never user input), and runs on the server at render time. Alternatives were a hand-written parser (more code, more risk) or no rendering. Reviewed by the backend: acceptable; revisit if the legal text ever comes from user-editable input.

**Passkey signing methods.** The library's default list adds a post-quantum method (ML-DSA) on some runtimes. A phone that picked it registered a passkey whose sign-in signature is about 3,200 characters, over the 2,048 limit of the sign-in check, so it could never sign in. Registration now offers only ES256 (-7) and RS256 (-257), the methods phones and Windows actually use. Test added. Raising the limit instead was rejected: it widens what the server must parse for no benefit. Passkeys already registered with another method (none on production; staging only) would need removing and re-adding.

**Opaque staff reference.** Successful lookups now carry `staff_ref`: a 32-character HMAC of the organisation and Employee ID under its own domain ("staffref"), identical for PIN and passkey sign-in, so a half-written fault note can be restored for the same person. It is a label that grants nothing, does not reveal the Employee ID, and is computed on the server. For passkey sessions the database hands the server the organisation and Employee ID for the lookup only; the server strips them before the response leaves.

**Manager counts.** `list_staff_passkeys` now includes people who have left (`staff_active: false`; their passkeys are already off) and sorts active staff first. `loadStaffPasskeysResult` returns `{ ok, rows }` so a screen can tell "lookup failed" from "nobody has one". `loadStaffPasskeys` still returns the plain list.

Migration `20270114000100_passkey_followups.sql` (two functions replaced, same signatures and grants).

## D-093 (11 Dec 2026): customer deletion and export made complete

**Defect found while reviewing Codex's Delete customer request.** `delete_organisation` and `export_organisation` were last updated on 30 Dec 2026. About 29 tables added since hold customer data (tasks, inspections, forms, handovers, plan changes, upgrade requests, passkeys, quarantine records, dock controllers, promotions, payments). About 25 had links that blocked the delete, and several protection triggers refused every delete (`entitlement_grants` refused all), so deleting any customer who had used those features failed with a database error. None of the tables were exported, which also undermined the Privacy Act access and deletion promises in the draft policy.

**Fix (migration `20270115000100_org_offboarding_complete.sql`).** Both functions cover every table. The append-only triggers now allow a DELETE only while `assettap.org_delete` names that row's own organisation. That setting is set solely inside `delete_organisation` (service role only), so no app role can use it, and updates, truncates and other organisations' history stay protected. `platform_audit_log` is kept on purpose. The export strips hashes, tokens, key material, storage paths and idempotency keys through `_export_clean`; internal platform notes, owner notices and one-off passkey challenges are not exported (reasons listed in the test).

**Guard test.** `tests/db/org-deletion-complete.test.ts` fails whenever a table with an `org_id` (or a non-cascading dependent) is added without being deleted and exported, or listed with a reason. It also fills every table for two organisations, deletes one, and checks nothing is left, the other is untouched, the exception stays closed and the functions stay service-role only.

**Still to do with the server action:** inspection photos live in Supabase Storage, which the database delete does not remove. The action must remove them (and log failures).

**Platform-owner action (same day).** Migration `20270116000100_platform_org_delete.sql` adds `platform_org_delete_preview` and `platform_org_delete`: platform owner (`is_platform_admin()`), fresh authenticator code (`_recent_mfa(10)`), then the existing `delete_organisation` (exact name, no live subscription, audit entry). The app action (`app/platform/(console)/organisations/[org]/delete-action.ts`) removes inspection photo files from storage after the rows are gone and is switched on only where `ALLOW_CUSTOMER_DELETE=1` (staging).



## D-094 (11 Dec 2026): audit remediation

- **Billing locks and binding (findings 5 to 10).** One billing action per organisation at a time (`billing_locks`, 90 s lease, fails closed). Plan-version stamping is part of the webhook transaction. Upgrade amounts are re-quoted and bound to what the customer accepted. Unknown Stripe prices are recorded and ignored, never granted.
- **Customer deletion (1, 2, 20).** The privileged function itself checks `platform_switches.customer_delete` (OFF by default; enabled on staging only; production stays off until the owner decides). File cleanup and sign-in account retirement (30 days, platform staff excluded) are queued in the same transaction and drained with retry.
- **Shifts (11, 12).** Approved double-shift pairs are data (`double_shift_pairs`); an invalid choice is refused, never silently replaced.
- **Photos (13).** A photo must be a complete JPEG with sane dimensions and no metadata blocks.
- **Headers (15), outage behaviour (16, 17).** Token routes get privacy headers by path wildcard. Emergency switches keep the last value and back off for 5 s. Only the operator console sign-in fails closed when the rate counter is down; customer sign-in, sign-up and reset stay fail-open because Supabase Auth has its own limits and nothing safety-related depends on it.
- **Legal (18).** Server-side append-only acceptance record, enforced at checkout only once the owner publishes approved versions. The record is keyed to the sign-in account id with no cascade so it survives deletion as evidence.
- **Messages and retries (19, 22).** Truthful email messages; every queued email carries an idempotency key and a failed report no longer stops the batch.
- **Not changed:** job frequency (21) needs paid infrastructure (owner decision).


## D-095 (12 Dec 2026): an ended subscription stops collecting and returning (owner decision, reverses an earlier safety rule)

- **Decision (owner's instruction):** when an organisation's subscription has ended (status cancelled) or the organisation is suspended, nothing works for the client: staff cannot collect or return equipment by QR, kiosk, passkey, dock or manager action. This reverses the earlier rule (CLAUDE.md rule 5, D-0xx) that returns always work.
- **How it is enforced:** a database trigger on `asset_events` refuses new `collected` and `returned` events for such an organisation (`20270117000600_subscription_ended_stops_equipment.sql`), so no route can bypass it. Staff get a plain message (`subscription_ended`) and nothing is recorded.
- **What still works:** a late payment (past due, even after the grace period) does not stop collecting or returning. Managers can still sign in to see billing and start a new subscription. The history, audit log and data are kept. Everything resumes when the subscription is active again.
- **Consequence the owner accepted:** equipment that is out when the subscription ends stays recorded as out (nothing is lost, but nobody can return it in the system until a plan is active again). For an aged-care customer that can mean phones, radios or keys that physically come back but stay "out" on the board. A manager "close out" action was **not** built (it would be a new feature).
- **Risk to revisit:** a cancellation at the end of a billing period stops the whole facility's equipment at that moment. Consider a short wind-down period (for example 7 days of returns only) before launch.

**D-095 update (12 Dec 2026, owner): 7 day wind-down.** Collecting stops the moment the subscription ends (or the organisation is suspended); returns keep working for 7 days (`org_billing.ended_at`, `_wind_down_days()`), then stop. Staff returns during the wind-down carry a `notice` ("Returns will stop working in N days"). Managers read the state with `billing_wind_down(org)` (`none`, `winding_down`, `stopped`, `days_left`, `returns_until`). Starting a new plan clears the clock. This answers the "items stuck out" consequence above for 7 days only; a manager close-out action is still not built. Win-back e-mails (day 0, day 5, day 8) are specified in `docs/TEAM_HANDOFF.md` but cannot be sent until an e-mail provider is connected (AU-04).

## D-097: Website enquiries are stored by the app, not by a form service (12 Dec 2026)

The public marketing website (separate repository, static) needs a working enquiry form on Vercel, where Netlify Forms does not exist. Decision: the site posts to the app's `POST /api/enquiry` through its own same-origin proxy (a Vercel rewrite), so the site's content policy keeps `connect-src 'self'` and no CORS is opened.

Controls: only exact origins in `ENQUIRY_ALLOWED_ORIGINS` may post (empty setting = endpoint closed, 503); JSON only, 8 KB, strict schema; honeypot, instant-submit and link-spam traps (answered like a success, nothing stored); rate limits per address, per e-mail and global, failing closed; the table is reachable by nobody directly (only `record_website_enquiry`, service role); a 300-a-day cap in the database; only platform staff can list or mark enquiries (audited). No e-mail is sent yet: that needs the e-mail provider (AU-04). Migration `20270118000100_website_enquiries.sql`, tests `tests/unit/enquiry.test.ts` and `tests/db/website-enquiries.test.ts`.

## D-098: One public front door: the app's own marketing pages redirect to the website (12 Dec 2026)

The owner chose the separate static site (repository `ASSET-TAP`, served at `asset-tap.vercel.app`) as the public website for launch. The app also has its own public pages (`/`, `/about`, `/contact`, `/pricing`, `/how-it-works`, `/for-managers`, `/help/...`), so two sites could say different things, split enquiries and compete in search. Decision: when `MARKETING_SITE_URL` is set to the website's bare https origin, those seven routes redirect there (`lib/marketing-redirects.ts`, wired in `next.config.ts`). The app keeps sign-up, login, the manager, staff, kiosk and platform screens, and Terms and Privacy.

Controls: off when the setting is empty or anything other than a plain https origin (no path, query, credentials or trailing slash; hostile forms are unit tested), so nothing changes by default. Redirects are temporary (307), so switching the setting off restores the pages and nothing is cached for good. No account, staff, platform, legal or API route is captured (tested). The marketing page files stay in the repository and are not deleted, so the decision can be reversed without a code change.

Residual: this changes what visitors to the app's own address see, so it is only switched on where the owner agrees (staging first). Codex's marketing screens become unreachable while it is on; the blue site is now the one to edit. The app's in-app link `/help/getting-started` (Welcome page) now lands on the website's Help page.


## D-099: Company details and the Terms / Privacy text are edited by the owner in the owner portal (12 Dec 2026)
The owner asked to edit the company's details (legal name, ABN, contact emails, phone, address) and the final Terms and Privacy text in the owner portal and have them appear on the right pages. Decisions: **platform owner only** (a service administrator cannot even read it), a fresh authenticator code to change anything, every changed field audited with old and new values. Each detail has its own "show on the public website" switch; the accounts email can never be public. The ABN and ACN are checked with the official algorithms and phone numbers must be Australian. The sales email can be changed but never removed. Terms and Privacy are saved as a draft, previewed, then **published as a named, dated version that can never be edited or deleted** (append-only, like the other ledgers). Publishing text does not by itself force customers to accept it: acceptance is a separate choice per version, because the checkout tick-box is a screen the design agent builds. The owner's text is parsed on the server into plain blocks (headings, paragraphs, lists, bold, italic, https and mailto links only); nothing typed there can become markup or script. The website reads both through same-origin proxies and writes them with text nodes only. No new dependency.

## D-100: Billing sender, test emails and opt-in promotional email (13 Dec 2026)

The owner asked for a billing sender, a "send a test email" button and customer email preferences. Decisions: **billing** is a fourth sender (falls back to the admin address; replies go to the accounts email). **Test email** only ever goes to the owner's own sign-in address: the database authorises, rate limits (10 an hour), audits and returns that address, so the recipient cannot be chosen. **Promotional email is opt-in** (off until the person ticks it in Settings), every change is kept in an append-only history of user ids only, and each promotional email must carry a signed page link and a one-tap (RFC 8058) link; the sender must check `marketing_is_subscribed` before every send. The unsubscribe page changes nothing until a button is pressed, so mail scanners cannot unsubscribe people. Existing manager alert choices (`notification_prefs`) are unchanged.

Residual: no email provider is connected, so none of this has sent a real message. The consent and unsubscribe wording and the Spam Act position still need the lawyer.

## D-101: One Publish button for plan prices (13 Dec 2026)

The owner found pricing too complex, and a saved draft did not appear on the website. The cause was the design, not a fault: a draft is private until published, and publishing was three separate forms (save, create Stripe prices, review and publish) with the last one folded away. Decision: keep every database check, the audit entries and the draft concept, but run the three steps from one **Publish** button (with **Save draft only** beside it), stop at the first failure, never publish a draft that failed an earlier step, and show a plain list of what would change (including a plan name change) before publishing. Prices are still created in Stripe test mode only; live prices need the owner's separate approval. Discount codes need only a code, a type, an amount and what they apply to; the rest are optional.

## D-102: Manager alert routing (13 Dec 2026)

The owner asked whether managers should choose which of their people get which alerts (for example fault and inspection alerts to the maintenance manager only). Decisions: routing is **per facility and per kind** of alert (the same eight kinds as personal preferences), stored in a new closed table `alert_routes`, and applied in the one function that already decides recipients (`_alert_recipients`), so every existing alert follows it with no other change. Routing only **narrows** who among the already-eligible managers gets an alert; it never adds anyone. **Fallbacks keep an alert from being lost:** no route saved means everyone eligible, exactly as before; if nobody chosen can receive it (opted out, left, lost access) it goes to everyone eligible; owner escalations and mandatory safety quarantines ignore routes. Only someone who may change the facility's alert settings (`manage_shifts`) can read or change routes, only people who manage that facility can be chosen (maximum 25), and each change is audited with counts only, never addresses. **Floor staff are not included:** they have no email on file, so alerting them needs the owner's decision on storing contact details (privacy and consent), and SMS is deferred.

