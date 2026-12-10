# AssetTap master roadmap

Status: **PLAN, awaiting owner approval.** No implementation beyond documentation has started. Written 2 Dec 2026 after auditing the real repository, the production database and the live site (see `docs/PROGRESS.md` and the findings register in `docs/RELEASE_READINESS.md`).

How to read this: phases are in the order you specified, but the work is scheduled in **waves** (section 4) because dependencies cut across phases. Every milestone has an ID (`M<phase>.<n>`), what it delivers, what it depends on, how it is proven (tests), and a relative size (S = days, M = about a week, L = 1 to 3 weeks, XL = 3+ weeks of focused engineering). Sizes are estimates, not promises. Every milestone ends with: tests passing, security review, docs updated, separate commit, known limits disclosed (your definition of done).

## 1. Starting point (verified)

- Working MVP on production (Vercel `syd1` + Supabase Sydney): QR and kiosk collect/return/fault, manager board, assets, labels, staff, history/CSV, kiosks, spreadsheet staff import, audit log, rate limiting with manager unlock.
- Green baseline: 173 automated tests (including real-Postgres concurrency), lint, strict typecheck, production build, `npm audit` 0 vulnerabilities, CI green on GitHub.
- Independent reviews (database SQL and application code) found **no cross-tenant read/write, no privilege escalation and no double-checkout path**. They did find real defects and design limits, listed below and registered as IDs (`S-n` security, `B-n` bugs, `T-n` tech debt) in `docs/RELEASE_READINESS.md`.

Findings that shape the plan:

| Area | What the audit found | Where fixed |
| --- | --- | --- |
| Sign-in | Single factor; Employee IDs are guessable; facility-wide lockout can be triggered by anyone holding a label; a kiosk's 5-failure limit is shared by every person at the tablet; `clear_pin_lockout` resets the daily counter | M2.2 |
| Integrity | Idempotent replay ignores which action was asked (and one race path ignores the asset); timestamps use transaction start so a lock wait can produce `returned_at < checked_out_at`; `org_id` not tied to facility on `custody`, `asset_events`, `audit_log`; one-org-per-user check is racy; row locks taken before authorisation; seed has no production guard | M1.3 |
| Privacy | Immutable ledgers hold staff names (`asset_events.response`) and manager emails (`audit_log`): conflicts with correction/deletion duties | M2.4 |
| Client bugs | Old PIN sheet reappears after "clear this screen" (verified); idempotency key reused across different actions after a network error (verified); idle reset races in-flight requests; focus management gaps; reflected `?ok=`/`?error=` banner text | M1.2 |
| Gaps | No roles, facility scoping, password reset, MFA, invitations, email, scheduled jobs, error pages, browser or accessibility tests, billing, platform dashboard, monitoring | Phases 2 to 7 |
| Operations | No staging; backups unverified; branch protection and secret scanning unverified; production pepper was shown in a chat; repo is public | M1.5, M1.6, owner actions |

## 2. Owner decisions and external prerequisites

I will make routine technical decisions myself and log them. These need you, because they cost money, change access, or are product/legal calls. Anything marked **blocker** stops only the dependent milestones; independent work continues.

| # | Decision / prerequisite | My recommendation | Blocks |
| --- | --- | --- | --- |
| O-1 | **Approve this plan** and the wave order in section 4 | Approve; I review with you after each wave | everything |
| O-2 | **Staging environment** (separate Supabase project in Sydney + Vercel staging). Cost depends on your Supabase plan and free-project limits | Approve | M1.6, Stripe, e2e on real Supabase |
| O-3 | **Confirm production Supabase plan** and whether daily backups / PITR are on (I cannot read this) | Paid plan with PITR before real data | M1.6, M7.4, go-live |
| O-4 | **Rotate the production `PIN_PEPPER`** (it appeared in a chat transcript). Cheap now: one test staff member in production | Do it this week; procedure in `docs/DEPLOYMENT.md` | go-live |
| O-5 | **Repository visibility.** Code is public today | Make private for a commercial product | none (affects free GitHub features) |
| O-6 | **Branch protection** on `main` (require the `checks` job) and **enable secret scanning + Dependabot alerts** (API says alerts are disabled; I lack permission to read the rest) | Enable all | none |
| O-7 | **Sending domain for email** (for example `mail.<yourdomain>`) and a transactional email account (Resend recommended) | Provide domain + create account; I generate DNS records for you | M2.3 password reset, M3.3, M6.5, M7.1 (**blocker** for all notification work) |
| O-8 | **Stripe account in test mode** and test API keys placed in Vercel/GitHub secrets (never in chat) | Create now; live mode stays off | M6.3 (**blocker**) |
| O-9 | **Sentry**: send a fresh handoff code when I am ready to run it (codes expire in 5 minutes) | I will tell you when | M7.3 |
| O-10 | **Pricing assumptions** for plans and limits. I will build configurable plans with clearly labelled placeholder values | Decide before launch, not before building | final plan table only |
| O-11 | **Condition photos policy**: optional per facility, off by default | Approve (D-P8) | M3.6 |
| O-12 | **Custom production domain** | Buy before printing any real QR labels | M9, real label printing |
| O-14 | **Marketing website (draft PR #9).** Author fixes MK-1 (build-breaking type error), MK-2 (contrast), MK-3 (heading) on that branch, then it merges first; decide plan limits and GST wording (MK-5); allow a Vercel preview deployment of a fixed copy if you want a clickable preview | Recommend: fix, then merge before Wave E | M5.8, M6.2 |
| O-13 | **Legal review** of privacy policy, terms, data-breach procedure by an Australian lawyer | Engage before first paying customer | go-live |

Design proposals that need your explicit nod because they change security behaviour are in `docs/DECISION_LOG.md` (D-P1 credential redesign, D-P2 roles, D-P5 jobs, D-P7 billing). I will not change production access controls until you approve them.

## 3. Dependency map

```
M1.2 client bug fixes ----------------------------------------------\
M1.3 DB integrity patch -> M2.1 RBAC ---> M2.2 Credentials ---------> M3.2 Transfers -> M4.3 Inter-facility transfers
M1.4 browser/a11y test infra (staging for manager flows: M1.6)         \-> M4.1 Multi-facility model -> M4.2 Switcher/reporting
M1.5 CI hardening                    \-> M2.3 Manager auth (needs O-7 email) -> M6.1 Platform admin -> M6.4 Platform dashboard
M1.6 Staging + backups (needs O-2,O-3)\-> M2.4 Ledger privacy + audit        -> M7.5 Retention/deletion
M5.1 Design system (parallel from start)
O-7 email -> M7.1 email -> M3.3 notification outbox -> M3.4 overdue/escalation, M3.7 maintenance alerts, M6.5 support requests
M7.2 scheduled jobs -> M3.3, M3.4, M7.4
M3.1 Shifts/due dates -> M3.4, M3.5 missing, M3.9 analytics, M5.3 dashboard
M6.2 Plans/limits -> M6.3 Stripe (needs O-8) -> M6.4 dashboard
```

Critical path: **M1.3 → M2.1 → M2.2 → M3.2 → M4.3** (integrity, permissions, credentials, transfers, cross-facility). Second chain: **O-7 → M7.1 → M3.3 → M3.4**. Third: **M2.1 → M2.3 → M6.1 → M6.4**.

## 4. Execution waves (what happens in what order)

| Wave | Milestones | Why now |
| --- | --- | --- |
| **A. Stabilise** | M1.2, M1.3, M1.4, M1.5 (+ owner actions O-4, O-3, O-5, O-6) | Fix verified bugs and integrity gaps in the live app before building on top; get browser tests and stronger CI in place so everything after is proven |
| **B. Foundations** | M1.6 staging, M2.1 RBAC, M5.1 design system, M7.1 email + M7.2 jobs (when O-7 arrives), M7.3 Sentry | Permissions, staging and delivery plumbing that nearly every later feature needs |
| **C. Identity** | M2.2 credentials, M2.3 manager auth, M2.4 ledger privacy and audit | The security redesign you asked for, on top of RBAC |
| **D. Equipment** | M3.1, M3.8 (parallel), M3.2, M3.3 → M3.4, M3.5, M3.6, M3.7, M3.9 | The product's main value additions |
| **E. Scale-out and UX** | M4.1 to M4.4, M5.2 to M5.7 | Multi-facility, then the polished interface over the finished features |
| **F. Commercial** | M6.1 to M6.6, M7.4 to M7.7 | Platform dashboard, Stripe test mode, plan limits, legal/ops |
| **G. Release** | Phase 8 final gates, Phase 9 | Independent re-review, restore drill, staging soak, go-live checklist |

**Update 7 Dec 2026:** the critical-fixes brief (D-051, branch `dev/critical-fixes`) and the 7-feature brief (D-052, branch `dev/new-features`: shift return rules, job pop-ups, designations, tablet enrolment QR, handover dashboard, plan changes, owner emails) are done in the repository and on staging. Neither is merged or in production. Next: owner review of both pull requests, Stripe test keys, an email provider, and a decision on a more frequent scheduler.

Between waves I stop, report in plain English, and you approve the next wave. Within a wave I run to completion without asking about minor choices.

## 5. Phase 1: Foundation and technical audit

| ID | Deliverable | Depends | Proof | Size |
| --- | --- | --- | --- | --- |
| M1.1 | Audit, memory documents, this plan, findings register | none | docs reviewed with you | S (**done**, awaiting approval) |
| M1.2 | Client fixes: B-1 stale PIN sheet, B-2 per-action idempotency keys, B-3 idle/in-flight race (session generation), B-4 focus management and "about to clear" prompt, error/not-found/global-error pages, fixed-string flash codes instead of reflected text, landing/README copy, numeric-ID warning in import, xlsx decompression-size guard | none | Playwright regression test per bug (M1.4), unit tests | M |
| M1.3 | **Migration 0005 integrity patch:** replay must match action and asset (both paths); `clock_timestamp()`/monotonic timestamps; composite `(facility_id, org_id)` FKs on custody/asset_events/audit_log; authorise before locking in manager functions; hash-format validation on kiosk functions; org-creation advisory lock; seed production guard; `public_asset_info` returns invalid for retired; FK covering indexes; purge in batches. Each item gets a failing test first | none | PGlite + real-Postgres tests; structural fingerprint compared with a fresh build | M |
| M1.4 | In-repo Playwright harness (staff flows on a real Postgres via the RPC stub, rebuilt from my earlier scratch harness), axe accessibility checks, phone/tablet/desktop viewports, CI job | none | CI runs e2e green; failing-then-passing tests for B-1..B-4 | M |
| M1.5 | CI hardening: actions pinned by SHA, gitleaks secret scan, CodeQL, dependency review, migration lint, Dependabot rules (ignore TS 7 and `@types/node` major; merge safe action bumps), recommended branch protection | none | CI green; deliberate secret/vuln canary fails as expected | S |
| M1.6 | Staging (O-2): Supabase project, Vercel environment, fictional pilot-data generator (30 employees, 10 phones, 5 radios, 5 key sets), backup status verified (O-3), restore drill in isolation, documented RPO/RTO | O-2, O-3 | restore drill report in `docs/RELEASE_READINESS.md` | M |
| M1.7 | Production pepper rotation procedure + versioned-pepper design | O-4 | procedure tested on staging | S |

## 6. Phase 2: Security and authentication

| ID | Deliverable | Depends | Proof | Size |
| --- | --- | --- | --- | --- |
| M2.1 | **RBAC (done in repository, not applied to hosted DBs).** Roles `owner`, `org_admin`, `facility_manager`, `viewer` with facility-scoped grants in the schema from day one (so Phase 4 needs no re-migration); `_require_permission(org, facility, permission)` replaces `_require_member`; RLS rewritten with the faster `org_id in (select …)` form; existing owner/manager rows migrated; permission matrix documented | M1.3 | role × function × org test matrix; zero cross-org access | L |
| M2.2 | **Credential redesign (D-P1).** Org-level person model with facility assignments; Employee ID identifies, separate 6-digit PIN authenticates (HMAC includes person id and pepper version); first PIN via manager-issued one-time setup code (never ID alone); legacy credentials flagged and allowed only to start PIN setup, with a managed sunset; PIN change/reset flows; counters per person-and-source, per person (auto-expiring soft lock, manager unlock), per source (credential stuffing); **kiosk and QR sources isolated** so label flooding cannot lock tablets; facility-wide lockout replaced by an alert; trivial PINs rejected; new two-step entry UI | M2.1 | migration tests on a copy of production-shaped data; concurrency tests on the new path; lockout-abuse tests (attacker cannot lock out a person on their enrolled kiosk or another source); real-Postgres burst tests | XL |
| M2.3 | **Manager auth lifecycle:** password recovery, confirmation callback, TOTP MFA (enrolment, challenge, enforced for owners and for sensitive actions), invitations (single-use signed tokens, role assignment, expiry, revocation), session controls (sign out everywhere, idle timeout where the plan allows), sign-up protection (CAPTCHA, confirmed email required for organisation creation, quotas) | M2.1, O-7 | Playwright against staging Supabase; invitation and recovery abuse tests | L |
| M2.4 | **Ledger privacy and audit:** stop storing staff names in `asset_events.response` (join at read time); controlled pseudonymisation path for erasure/correction requests that keeps the ledger intact; audit actions for roles, invites, MFA, exports, config; audit viewer filters and export; retention rules | M2.1, M2.2 | tests that history stays complete after anonymising a staff member | M |
| M2.5 | **Secure support access:** customer-approved, time-boxed, read-only-by-default support grants, fully audited (schema now, interface in M6.4) | M2.1 | grant expiry and scope tests | S |
| M2.6 | **Security regression suite:** catalog-driven cross-organisation tests for every table, view and function; rate-limit and abuse scenarios; independent SQL re-review | M2.1 to M2.4 | suite part of CI | M |

## 7. Phase 3: Equipment management

| ID | Deliverable | Depends | Proof | Size |
| --- | --- | --- | --- | --- |
| M3.1 | **Shifts and due dates:** configurable AM/PM/night shifts per facility (overnight aware), expected-return rules (end of shift or N hours), overdue grace, `custody.due_at` computed DST-safely; existing `overdue_hours` becomes the default | M2.1 | boundary tests across AEST/AEDT changes, overnight shifts, shift edits mid-custody | L |
| M3.2 | **Direct transfers:** request, accept, decline, cancel, expire; both employees authenticate; asset stays with the giver until acceptance (no gap); atomic custody swap; manager override (audited); kiosk and phone UI | M2.2 | race tests: accept vs return vs force-return vs expiry; idempotency; real-Postgres concurrency | XL |
| M3.3 | **Notification platform:** outbox table with dedupe keys and retry/backoff, rules and recipients, templates, unsubscribe for non-critical mail | M7.1, M7.2 | delivery tests with a local test mailbox; no duplicate sends | L |
| M3.4 | **Overdue alerts and escalation:** scheduled evaluation, escalation levels to manager then owner, fault alerts | M3.1, M3.3 | time-travel tests; idempotent sweeps | M |
| M3.5 | **Missing equipment and recovery:** `missing` status, auto-flag option, recovery workflow with inspection | M3.1 | status machine tests; custody integrity | M |
| M3.6 | **Condition reports and optional photos (D-P8):** private storage, server-side upload, size/type limits, EXIF stripping, signed URLs, per-facility switch (default off), retention | M2.1, O-11 | storage-policy tests, oversize/wrong-type rejection | L |
| M3.7 | **Maintenance and inspections:** schedules, checklists, append-only records, due alerts, optional collect-block when inspection is overdue. **Done in the repository (migration 20261212000100); not applied to production.** | M3.3 | schedule maths and alert tests | L |
| M3.8 | **Asset management:** CSV/Excel asset import (reusing the staff-import parser safely), server-side search/filter/pagination with indexes, QR label management (batch reprint, rotation, formats), NFC-compatible URLs (the existing URL works; add write guidance) | M1.3 | import fuzz tests; pagination at 5,000 assets | M |
| M3.9 | **Utilisation analytics:** hours out, collections per day/shift/category, idle equipment, CSV export | M3.1, M3.2 | aggregate tests on pilot data | M |

All of Phase 3 preserves: one transaction per action, idempotency keys, row locks plus unique indexes, append-only events, and returns always allowed.

## 8. Phase 4: Multi-facility management

| ID | Deliverable | Depends | Proof | Size |
| --- | --- | --- | --- | --- |
| M4.1 | **Mostly done (migration 20261213000100, not applied to production; archiving and URL-scoped facility not done, see D-033).** Facility CRUD and editable settings (time zone, thresholds, shifts), staff assignments, facility-scoped grants, URL-scoped facility (`/manage/f/[facility]/…`) validated through RLS (fixes the "first facility" assumption) | M2.1, M2.2 | isolation and routing tests | L |
| M4.2 | Facility switcher, organisation-wide dashboards and reports, owner vs facility-manager views | M4.1 | role-view tests | M |
| M4.3 | Secure inter-facility equipment transfers (manager approval on both sides, ledger entries in both facilities; schema change for moving an asset between facilities) | M3.2, M4.1 | cross-facility and cross-org attack tests | L |
| M4.4 | Isolation suite expansion for every new table and function (continuous gate) | M2.6 | CI | S, ongoing |

## 9. Phase 5: Professional UI/UX

| ID | Deliverable | Depends | Size |
| --- | --- | --- | --- |
| M5.1 | Design system and app shell (tokens, components, loading/empty/error states, error and not-found pages), starts early and in parallel | none | M |
| M5.2 | Staff and kiosk interface v2 (two-step sign-in, large touch targets); **ten-second budget measured by Playwright** | M2.2 | L |
| M5.3 | Manager dashboard: live status, actionable overdue/fault alerts, shift handover overview | M3.1, M3.4 | L |
| M5.4 | Guided onboarding wizard; search, filters and reporting polish | M4.1 | M |
| M5.5 | Printable branded QR labels (logo, colours, formats) | M3.8 | S |
| M5.6 | Isolated fictional demo environment (separate data, scheduled reset, no real email) | M1.6 | M |
| M5.8 | **Marketing site integration:** merge the reviewed marketing branch (after MK-1 to MK-3), adopt shared design tokens so the jump from marketing pages to `/login`, `/signup` and `/manage` is seamless, replace `components/marketing/plans.ts` with an adapter over the shared plan registry, real contact path, Open Graph metadata, Playwright tests for the demo and pricing toggle, demo gets a simulated sign-in step so it matches the real flow | M5.1, M6.2, M1.4 | S-M |
| M5.7 | Accessibility and responsive audit (axe, manual keyboard and screen-reader pass, phone/tablet/desktop) | M5.1 to M5.5 | M |

## 10. Phase 6: Commercial SaaS infrastructure

| ID | Deliverable | Depends | Proof | Size |
| --- | --- | --- | --- | --- |
| M6.1 | **Platform admin foundation:** separate `platform_admins` table, separate `/platform` route group, MFA required, server-only service-role use after an admin check, platform audit log | M2.1, M2.3 | auth tests: tenants can never reach it | L |
| M6.2 | **Plans and entitlements** (design in `docs/BILLING_ARCHITECTURE.md`; plan keys and intervals shared with the marketing site): configurable `plans` (assumptions documented), `subscriptions`, limits enforced in database functions (facilities, assets, staff); **returns are never blocked** | M2.1 | limit tests; expired/suspended org can still return | M |
| M6.3 | **Stripe test mode:** products/prices, Checkout, free trials, billing portal, signature-verified idempotent webhooks (`stripe_events`), payment-failure states, cancellation, billing event history | M6.2, M1.6, O-8 | lifecycle tests with Stripe test clocks/CLI; replay and out-of-order webhook tests | XL |
| M6.4 | **Platform owner dashboard:** customers, facilities, asset counts, trials, revenue metrics, onboarding status, suspension/reactivation, support requests, platform health, audited admin actions | M6.1 to M6.3, M6.5 | access and audit tests | L |
| M6.5 | Support requests (in-app form → table → email) | M7.1 | delivery test | S |
| M6.6 | Lifecycle invariant tests: trial, active, past due, cancelled, suspended: staff return always works | M6.2 | CI gate | S |

## 11. Phase 7: Operations

M7.1 transactional email (Resend, SPF/DKIM/DMARC, templates, Supabase Auth mail through it) **(O-7)**; M7.2 scheduled jobs (`pg_cron` for database jobs, protected cron route for email sweeps, heartbeat table) **(D-P5)**; M7.3 monitoring (Sentry with PIN, Employee ID and QR-token scrubbing and replay off on staff pages; uptime monitor; `/api/health`; structured logs with request ids) **(O-9)**; M7.4 backups and recovery (see M1.6, scheduled external dump, quarterly drill); M7.5 legal drafts (privacy policy, terms, retention and deletion procedures including staff anonymisation and organisation deletion via a controlled purge, incident response, sub-processors; all marked **requires professional review**); M7.6 feedback collection and support contact; M7.7 data-minimisation guards (warnings on free-text fields; no resident information anywhere).

## 12. Phase 8: Quality assurance (continuous, with final gates)

Every milestone adds its own tests; Phase 8 is the combined gate: unit; database integration; real-PostgreSQL concurrency (CI service); tenant isolation (catalog-driven); authentication and rate-limit abuse; Playwright e2e (staff flows on real Postgres, manager flows on staging Supabase); phone, tablet and desktop viewports; axe accessibility; shift and daylight-saving boundary tests; notification delivery; Stripe test-mode lifecycle; dependency scanning, secret scanning, CodeQL; production build verification; backup and restore in isolation. **Pilot dataset:** fictional organisation with 30 employees, 10 phones, 5 radios, 5 key sets, with scripted scenarios for collection, return, transfer, fault, maintenance, overdue, missing equipment and account recovery. Final gate: two independent reviewers (SQL, application) re-run on the finished code, and I recommend an external penetration test before the first paying customer.

## 13. Phase 9: Deployment preparation

Environment matrix verified (variables per environment, no production secrets in staging); staging deployed from `main` candidates; Supabase auth redirect URLs, SMTP and MFA settings verified; email deliverability checked; monitoring and alerts live; HTTPS and headers (including nonce-based CSP) verified; custom domain; recovery procedure rehearsed; go-live checklist signed off. **Production deployment and live Stripe stay off until you approve.**

## 14. Cross-cutting design rules

- **Billing never blocks returns.** `return` (and transfer-back, fault report) ignore subscription state; collection is gated by plan state only after a documented grace.
- **Ledger privacy.** Ledgers store identifiers, not names or emails; names are joined at read time; erasure pseudonymises the person row so history stays complete.
- **Time.** Store UTC; facility time zone for display and shift maths; every shift/due-date rule has AEST/AEDT boundary tests.
- **Performance budgets.** Staff action end to end under 1.5 s at the 95th percentile (fold the facility lookup into the database call: today a collect takes four round trips); manager navigation under 1 s; ten-second human target measured by e2e. All lists paginate server side (PostgREST caps at 1,000 rows silently).
- **Capacity assumptions** (documented, tested on staging): 5,000 assets per facility, 500 staff per organisation, 50 concurrent kiosk/phone users per facility. The per-facility advisory lock is acceptable at this scale; revisit if a customer exceeds it.
- **Migrations:** additive, forward-only, tested on PGlite and real Postgres, fingerprint-verified on each environment, never destructive on production.

## 15. Risks

| Risk | Mitigation |
| --- | --- |
| Credential migration locks staff out | Legacy window that only permits PIN setup; staged rollout on staging first; managers see per-person status; rollback keeps old hashes until cut-over |
| Scope is very large | Waves with approval gates; each milestone shippable on its own |
| Third-party prerequisites (domain, Resend, Stripe, Sentry, Supabase plan) arrive late | Documented as blockers per milestone; independent work continues |
| Vercel plan limits (commercial use, cron frequency) | Verify plan in M1.6; fall back to `pg_cron` + queue |
| Immutable ledgers vs privacy law | M2.4 design with professional review in M7.5 |
| Single-factor ID/PIN weakness persists until M2.2 | Production holds test data only; do not onboard real customers before M2.2 is live |
| Lock contention at larger sites | Capacity tests on staging; shard lock key by asset if needed |

## 16. Approval gates (I stop and ask)

Merging to `main` or any production deploy; production database migrations; changes to authentication or access control behaviour in production; paid services or plan changes; enabling live Stripe; adding a new sub-processor that receives personal data; deleting data; any change to the legal documents' meaning.

- **Guest staff access** (6 Dec 2026): migration `20261229000100`, `/manage/guests`, `docs/GUEST_STAFF.md`. Done locally; staging and production pending owner approval. Next on the roadmap: AssetTap Dock allocation and phone registry (vendor-independent backend only).
- **Equipment allocation and Dock backend** (6 Dec 2026): migration `20261230000100`, `/manage/equipment`, `/manage/readiness`, `docs/DOCK_ALLOCATION_INTERFACE.md`. Done locally; staging and production pending owner approval. Physical dock, firmware and gateway are ChatGPT's and not started.
- **Dock role rules and hardening** (6 Dec 2026): migrations `20261231000100`-`700` (plus the "phones must be set up" switch and the manager screens, D-049; on staging, not production) (PCA-only random allocation, models, controller identity, telemetry, held reservations, stations, role import). Applied to staging only. Manager screens built (not browser-checked). See `docs/DECISION_LOG.md` D-048, D-049.
- **Stage 5 part 1: recurring task schedules** (7 Dec 2026): migrations `20270105000100`/`200`, `/manage/tasks`, `pg_cron` generation every 15 minutes (D-067). On staging, not production. Next: part 2 (staff see, claim and complete tasks), part 3 (reminders and escalation).
- **Stage 5 part 2: staff do recurring tasks** (7 Dec 2026): migration `20270105000300`, `/kiosk/tasks`, `/a/<label>/tasks` (D-068). On staging, not production. Next: part 3 (reminders and escalation) and Stage 5 wrap-up (navigation).
- **Stage 5 part 3: manager alerts for recurring tasks** (7 Dec 2026): migration `20270105000400`, alert settings on `/manage/tasks` (D-069). On staging, not production. Stage 5 is feature-complete pending owner review; next is Stage 6 (maintenance and quarantine), which needs an owner decision on who may approve return to service.
- **Stage 6 part 1: quarantine and approved return to service** (7 Dec 2026): migration `20270106000100`, `/manage/quarantine` (D-070). On staging, not production. Next: part 2 (service, calibration and warranty dates; severity on staff fault reports; alerts).
- **Stage 6 part 2: service, calibration, warranty, quarantine alert** (7 Dec 2026): migration `20270106000200` (D-071). On staging, not production. Stage 6 is feature-complete pending owner review; next is Stage 7 (reporting).
- **Stage 7 part 1: operations report** (7 Dec 2026): migration `20270107000100`, `/manage/reports/operations` with CSV (D-072). On staging, not production. Next: owner-wide aggregates and audited detail access, only with owner approval.
- **Stage 7 part 2: organisation-wide totals** (7 Dec 2026): migration `20270107000200`, `/manage/reports/all-facilities` (D-073). On staging, not production. Stage 7 is feature-complete except audited detail access (needs owner design approval).

- **Plan gating and Extra access (7 Dec 2026): built, on staging only** (D-074). Owner picks the plan split in the plan builder.

### Commercial frontend completion pass — 9 December 2026

Review batch on `dev/commercial-frontend`: shift configuration presentation, public catalogue, owner plan review, manager and staff polish, and browser verification. The [frontend completion report](FRONTEND_COMPLETION_REPORT.md) records evidence and remaining hosted, contract and owner approval gates.

### Upgrade prompts and charge-on-upgrade: backend done, screens with design (10 Dec 2026)
Backend complete and on staging (D-091). Open: Codex screens (start-here items 1 and 2), 3D Secure routing (U-01), plan assignment for three unassigned features (U-02), an end-to-end run through the app (U-03), owner e-mail (U-04).
