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
