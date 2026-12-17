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
| 1.2 | P1 | Custom templates for task reminder, missed, escalation, quarantine, warranty; preview without sending | Five kinds existed | Done: ten editable e-mails, new `{task}` placeholder, "Preview without saving" with invented facts (nothing sent or saved), same link and injection rules as before | Unsafe placeholders and links rejected; preview sends nothing | Locally tested (DB 37 tests incl. rules parity, 7 unit tests); migration `20270109000200` on staging; page not browser-checked | this commit | No |
| 1.3 | P1 | Warranty expiry management | Verified: date and screen existed, **no reminder existed** | Added `warranty_sweep` (30 days ahead in the facility's time zone, once per item and date and person, daily cron, retired items and alerts-off facilities skipped), warranty email, preference switch | Reminder once per item per window; item status unchanged | Locally tested (4 DB tests, 2 unit tests); migration on staging; email still not delivered (no provider) | this commit | No |
| 1.4 | P1 | Staff fault reporting: category, minor/major, safety concern | Category list already existed; no severity | Added severity choice (minor, major, possible safety concern) on the staff screen (phone, tablet and kiosk share the same component), server-built note, mandatory manager alert for possible safety concerns; documented in `docs/FAULT_SAFETY_WORKFLOW.md`. No automatic quarantine (owner may decide otherwise) | Staff cannot approve return; works on phone, tablet, kiosk | Locally tested (3 DB, 4 unit tests); migration `20270109000300` on staging; staff screen not yet browser-checked on phone, tablet or kiosk | this commit | No |
| 1.5 | P1 | Manager task completion history | Done-by name, late flag and status were listed for the latest 60 only, no filters | Task history now has period (7, 30, 90 days), status and task filters, a count summary (done, late, missed, skipped, open), a 200-row cap with a message, and "form completed" marker. Same permissions as before; no ranking or scoring; no cross-facility view. Verification and inspection-evidence links do not apply to task completions in the data model (verification belongs to inspections), so none were invented | Facility-scoped; no cross-facility individuals | Locally browser-checked against staging data (3 filter views, axe clean); no new database objects | this commit | Only if visibility expands |
| 1.6 | P2 | Report filters, charts, CSV, PDF | CSV and date range exist | Filters, simple charts, PDF without a new heavy dependency if possible | Same permissions as the page; caps on ranges | Done (code; browser check pending in Stage 1 checkpoint) | Quick date presets, category filter and bar chart on the use report, CSV kept, "Print or save as PDF" via the browser's print (no new dependency); shared `ReportRange` component; 3 new tests | New dependency would need a decision-log entry |
| 1.7 | P1 | Navigation, banners, empty/error states | Known mobile fault-banner obstruction | Fix and sweep | axe clean, mobile screenshots | Done (code; phone screenshot check pending in Stage 1 checkpoint) | Job pop-ups are now a compact one-line card on phones, at most 2 shown with a "N more waiting" link, safe-area padding so they no longer cover the page. The reported "Not managed (anyone may collect)" control no longer exists in the code (searched app, components, lib), so nothing to remove | No |

## Stage 2: platform owner control

| ID | Pri | Requirement | Existing status | Required work | Status |
| --- | --- | --- | --- | --- | --- |
| 2.1 | P0 | Platform operator security (separate auth, MFA, DB enforcement) | Staging verified for 5 roles on `rc1`; new pages use `requirePlatform` and database checks | Re-test on this head; direct-URL and escalation tests | Done (staging DB; signed-in browser check pending): Re-tested: direct URLs of every new console page go to the operator sign-in when signed out (e2e); managers, support staff and strangers refused by the database (owner-control tests) |
| 2.2 | P1 | Owner commercial dashboard | `/platform` home and `/platform/revenue` exist | Inspect against the list; fill gaps with real data only | Done (staging DB; signed-in browser check pending): Done: counts dashboard on `/platform` (organisations, facilities, equipment, overdue, suspended, quiet 14 days, extra access, overrides, by plan); money stays on `/platform/revenue` (real Stripe records only) |
| 2.3 | P0 | Pricing and plan management | Plan builder, versions, setup fee, promotions, public catalogue | Verify each listed ability; archive safety | Done (staging DB; signed-in browser check pending): Existing plan builder, versions, setup fee, promotions and baseline verified in earlier stages; no new work |
| 2.4 | P1 | Feature catalogue | Done in Stage 2 (keys, states, dependencies, audit) | Verify public description and config fields | Done (staging DB; signed-in browser check pending): Existing catalogue verified; the kill switch (state 'disabled') now also beats the pilot plan (a gap found and fixed) |
| 2.5 | P1 | Release manager (states, plan, org and facility overrides, pilot, grants, emergency disable) | States, plan features, facility grants exist; org-level override and emergency disable not found | Add if missing | Done (staging DB; signed-in browser check pending): Done: organisation-level allow/block overrides (optional end date, reason, MFA, audited, cannot be edited), emergency disable already via feature state; fixed order of evaluation |
| 2.6 | P0 | Deterministic entitlement model plus tests | `_facility_has_feature` documented in D-074 | Write the order of evaluation; conflict tests | Done (staging DB; signed-in browser check pending): Done: order of evaluation written in the migration and tested (kill switch, core, deny, pilot, billing block, plan/grant/allow, expiry, other organisations untouched) |
| 2.7 | P1 | Pilot console | To inspect | Complete | Done (staging DB; signed-in browser check pending): Done: `/platform/pilots` (days in pilot, equipment, staff, events in 14 days, quiet flag, extra access) |
| 2.8 | P1 | Customer management (support notes, suspend, offboard) | Suspend and offboarding functions exist; support notes not found | Complete; no impersonation | Done (staging DB; signed-in browser check pending): Done: `/platform/organisations/[id]` with plan, facilities, overrides and append-only support notes; suspension and offboarding already existed; no impersonation |
| 2.9 | P0 | Owner audit history, searchable | `platform_audit_log` exists | Previous and new values, search view | Done (staging DB; signed-in browser check pending): Done: `/platform/audit` search by text, action and dates; previous and new value recorded for plan, feature state, suspension and billing changes |

## Stage 3: billing lifecycle and reconciliation (mock data only; done 8 Dec 2026)

| ID | Requirement | Finding | Work done | Status |
| --- | --- | --- | --- | --- |
| 3.1 | Lifecycle states and effects | Already implemented and tested (`billing.test.ts`, `customer_activation`) | Written down in `docs/BILLING_LIFECYCLE.md`; matrix test `billing-lifecycle.test.ts` | Done |
| 3.2 | Reconciliation with Stripe | Did not exist | `lib/billing/reconcile.ts` (pure, read-only, 9 tests), `listSubscriptions` read client (mocked, 2 tests), `/platform/billing-health`, migration `20270110000200_billing_snapshot.sql` (staging applied) | Done; not yet run against a real Stripe test account (none connected) |
| 3.3 | Downgrade safety | Already implemented (pause, never delete, restore on upgrade) | Verified by existing `plan-changes.test.ts` | Done |
| 3.4 | Checkout transparency | Plan page states prices are per facility and exclude GST, setup fee shown before payment, cancel any time | No change needed | Done |
| 3.5 | Payment failure handling | Past-due grace then block of new items; returns always work | Covered in matrix test | Done |
| Not done | Real Stripe test-mode run, live Stripe, tax invoices (GST/Stripe Tax decision), refunds UI | Need owner decisions or Stripe test credentials | Listed for `FINAL_OWNER_ACTIONS.md` | Open |

## Stage 4: notification engine (done 8 Dec 2026; nothing is sent to anyone)

| ID | Requirement | Finding | Work done | Status |
| --- | --- | --- | --- | --- |
| 4.1 | Notification engine | Outbox with dedupe, retries with backoff, leases, personal preferences, owner wording already exist | No change | Done (existing) |
| 4.2 | In-app notification centre | Did not exist | `/manage/notifications` and a header bell with unread count; each person sees only their own alerts from 30 days (same words as the email, owner wording applied, safety marked); mark all read; migration `20270110000300` (staging applied) | Done |
| 4.3 | Email and SMS provider abstractions, disabled | Email `Sender` existed; no SMS | `lib/notifications/channels.ts`: SMS interface, both channels report "Off: no provider connected"; shown on `/platform/jobs` | Done; no provider connected, no spend |
| 4.4 | Scheduler separation | One try/catch: any failure aborted the whole daily run | `lib/jobs/steps.ts`: each step isolated with a timeout, results recorded per run in append-only `job_runs`, visible on `/platform/jobs` with a "has not reported in 36 hours" warning; the route returns 500 when any step failed | Done |
| Not done | Real email/SMS provider, more frequent scheduling (Vercel plan), emergency alerting | Need your approval, spend or a plan change | Listed for `FINAL_OWNER_ACTIONS.md` | Open |

## Stage 5: website integration (8 Dec 2026)

Finding: the website branch (`codex/public-website`, 13 commits) is already part of this stack (merged earlier through `integration/rc1`): `git merge` of it into the current head reports "Already up to date". The `/admin` console and its colliding migration are gone (you chose `/platform`); the migration chain has a single `20261203000100`. So no merge was needed and nothing was merged into `main`.

| ID | Requirement | Result |
| --- | --- | --- |
| 5.1 | Website and app in one isolated branch | Done (this branch; `main` untouched) |
| 5.2 | `/admin` vs `/platform` | Resolved: `/platform` only |
| 5.3 | Claims audit (docks, trials, testimonials, certifications, SMS, emergency use) | Two claims removed ("docking station" in the guide; "NFC readers and other hardware would be quoted" on pricing, now "AssetTap does not sell hardware"). Guarded by `tests/unit/website-claims.test.ts` |
| 5.4 | Internal links | Test checks every fixed internal link resolves to a page |
| 5.5 | Responsive and accessibility | All public pages incl. about, contact, for managers, how it works: no accessibility violations (desktop and mobile) and no sideways scroll at 360, 390, 768 and 1440 px (e2e, 69 passed) |
| 5.6 | Pricing from the canonical catalogue, no free-trial wording | Verified by reading the code and FAQ ("No free trials") |
| 5.7 | Onboarding journey (sign up, organisation, plan, welcome) | Pieces exist and are tested separately; the whole journey needs a hosted sign-up with real email confirmation, which this environment cannot do. **Not verified end to end** |
| Not done | Sitemap, social previews, interactive demo (Stage 10.8); Vercel Production Branch change; merging to `main` | Owner approval or Stage 10 |

## Stage 6: verification Stage 5: integration; Stage 6: verification

Same table form will be filled in as each stage starts, after inspecting that area (billing: `lib/billing`, `docs/BILLING_ARCHITECTURE.md`; notifications: `lib/notifications`, outbox; integration: the website branches above). Out of scope and deferred: docking hardware, native apps, AI analytics, payroll, clinical records, medication, resident surveillance, unrestricted impersonation.

## Stage 6: final verification (8 Dec 2026, branch dev/final-programme)

| Check | Result (real output) |
| --- | --- |
| Migration chain rehearsal (`scripts/rehearse-upgrade.mjs`, throwaway local Postgres 16, starting from production's first five migrations, 71 later migrations applied in order) | 92 passed, 0 failed. Fixed the script's stale hard-coded count of 35 |
| Whole database privilege audit (new `tests/db/privilege-catalogue.test.ts`, covers every table and function automatically) | Every table has row-level security; no app role can write any table directly; anonymous visitors can read no table and run no function; every elevated function pins its search path; each function serves one audience (browsers or server) except the public plan list; every `platform_*` function refuses a non-operator |
| Tenant isolation, role matrix, concurrency | Existing suites (`rls`, `rbac`, `concurrency.pg`) pass on real Postgres; the privilege audit above extends isolation to all tables added since |
| Full suite on real Postgres | 127 files, 1499 tests passed, 0 skipped |
| Browser + accessibility | 128 passed, 4 skipped; public pages 69 passed |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Staging database advisors (read 8 Dec) | No errors. 1 info (tables with row-level security and no policy: deliberate, access only through functions). 2 warnings: signed-in users can run manager functions (deliberate, each re-checks membership) and leaked-password protection off (Supabase setting, owner action) |
| NOT verified | Signed-in browser checks on staging, real Stripe test mode, real email, hosted two-organisation acceptance run, load tests (Stage 8), independent penetration test |

## Extension registered 8 Dec 2026: Stages 7 to 9 (execute after Stage 6, sequentially)

Owner instruction: append at the next safe checkpoint, do not interrupt Stages 1 to 6, reuse what exists, keep every earlier rule (production protection, additive migrations, staging only, no spending, no live services). Status: **Stage 7 done 8 Dec 2026** (see `docs/CYBERSECURITY_REPORT.md`; no critical or high finding open from what was tested; independent pen test requirements documented); **Stage 8 done 8 Dec 2026** (see `docs/PERFORMANCE_REPORT.md`; lab numbers only; p95 < 1 s holds to 500 simultaneous users, not at 1,000 in an instant burst; 0 duplicate allocations and 0% failures at every level); **Stage 9 done 8 Dec 2026** (System health and Emergency pages, migration 20270110000400 applied to staging only, restore rehearsal passed locally, RPO 1 h NOT met without paid point-in-time recovery; see `docs/DISASTER_RECOVERY_PLAN.md`); **Stage 10 done 8 Dec 2026 as scoped in `docs/UX_AUDIT.md` (menu regrouped into seven groups, six-width audit, design docs; several polish items only partly done and signed-in screens not visually checked)**; Stage 11 done 8 Dec 2026 as scoped (see `docs/FINAL_DEVELOPMENT_REPORT.md`).

| Stage | Scope (from the owner's brief) | Reuse first | Acceptance (owner's words) | Spending or approval needed |
| --- | --- | --- | --- | --- |
| 7 Advanced cybersecurity | Network and app protection (WAF readiness, bot and DDoS, OWASP Top 10, injection, XSS, CSRF, SSRF, upload protection, rate limits, security headers and CSP, encryption in transit and at rest verification). Authentication and access (platform MFA, session revocation, suspicious-login detection, compromised-password detection, brute-force protection, secure recovery, least privilege, tenant and facility isolation, DB-level permissions, escalation tests, secure QR identifiers). Infrastructure (secret rotation procedures, dependency scanning, CodeQL and secret scanning, branch-protection readiness, webhook verification and replay protection, private storage, tamper-resistant audit, security regression tests, security event logging and alerting). Baseline: OWASP ASVS Level 2. Evaluate Vercel Firewall and Cloudflare without adding infrastructure | `SECURITY_REVIEW.md`, `lib/throttle.ts`, `scripts` attack script (187 checks), CI CodeQL/secrets/dependency-review, existing RLS tests | Zero unresolved critical or high findings; zero cross-tenant leakage, authentication, authorisation or entitlement bypasses in tested scenarios; independent penetration-test requirements documented | Independent pen test and any paid WAF are owner decisions |
| 8 Performance, scalability, reliability | App and database optimisation, caching that is tenant-aware, pagination, bundle size, image compression, index and query-plan review, pooling verification, import and report scale tests, retries with backoff, idempotency, double-submit and poor-Wi-Fi handling. k6 (or existing equivalent) load tests at 10, 50, 100, 500, 1,000 concurrent users for collect, return, handover, inspections, tasks, dashboards, reports, on isolated test infrastructure | `tests/db/concurrency.pg.test.ts`, existing idempotency keys, perf work in PR #8 | p95 collect/return under 1 s at agreed load; LCP 2.5 s or less at p75; failed requests under 0.1%; zero duplicate allocations; zero lost acknowledged transactions; 99.9% monthly availability objective subject to infrastructure validation | Heavy load must not hit production or shared services; capacity limits of the hosting plans will be recorded, not purchased around |
| 9 System health, monitoring, disaster recovery | 9.1 Security and System Health Centre inside `/platform` (availability, uptime history, API timings, DB use, auth health, sessions, suspicious logins, blocked requests, incidents, errors, failed jobs, notification and payment status, storage use, last backup, last deployment, resource and cost info; unavailable metrics shown as "Not configured", never invented). 9.2 Emergency control centre (maintenance mode, pause registrations, revoke sessions, suspend or reactivate accounts, disable optional features and integrations, restrict an organisation, incident procedure; fresh MFA, confirmation, reason, audit; returns and safety recovery stay available). 9.3 Provider-independent monitoring and owner-set alert thresholds (evaluate Sentry, Vercel, Supabase, uptime services). 9.4 Disaster recovery (backup, restore, point-in-time readiness, storage recovery, rollback, migration recovery, credential revocation, containment, continuity, manual accountability procedure, Australian data-breach assessment for professional review) with an isolated restore rehearsal | Stage 2 owner console and audit log, feature kill-switch and grants, `docs/DEPLOYMENT.md`, `RUNBOOK_*` | RPO 1 hour or less, RTO 4 hours or less, critical incident detection within 5 minutes where monitoring supports it, measured results recorded | Real backups, point-in-time recovery, uptime monitoring and error tracking mostly need paid or external services; the code will be ready and the gap listed in `FINAL_OWNER_ACTIONS.md` |

Deliverables added for these stages: `docs/CYBERSECURITY_REPORT.md`, `docs/PERFORMANCE_REPORT.md`, `docs/SYSTEM_HEALTH_GUIDE.md`, `docs/DISASTER_RECOVERY_PLAN.md`, `docs/INCIDENT_RESPONSE_RUNBOOK.md`; and updates to the final report, feature matrix, owner guide, release-candidate checklist and owner-action register. After Stage 9 the whole regression, security, performance and acceptance suites are rerun on the integrated release candidate. Results will be reported as measured, separating verified functionality, measured results, defects, external requirements, paid dependencies and launch blockers.

## Extension registered 8 Dec 2026: Stage 10 (design, interaction and UX), execute after Stage 9

Owner instruction: existing functionality, layouts, navigation and interactions only. No new business features, no duplicated functionality, no needless backend changes. Premium **light mode**; teal foundation `#0F766E`, brand dark `#0A3D39`, background `#F8FAFC`; restrained gradients, shadows, animation and rounding. All earlier rules stay (production protection, approvals, never edit applied migrations). Status of every row: **Not started** (registered only).

| Step | Scope | Reuse and guardrails |
| --- | --- | --- |
| 10.1 Design system | Audit and consolidate components: colours, type, spacing, buttons, icons, cards, inputs, tables, pagination, status indicators, tabs, dialogs, tooltips, skeletons, progress, empty and message states, breakpoints | `components/ui`, `app/design-system`, `globals.css`; semantic colours always paired with text |
| 10.2 Manager portal | Collapsible sidebar (mobile drawer) in the owner's seven groups (Overview, Equipment, People, Operations, Maintenance, Reporting, Administration); header with facility selector, breadcrumbs, existing notifications, account menu, current shift; clickable dashboard cards to filtered records | Nav follows existing roles, permissions and feature entitlements (locked features show the upgrade notice); never show unauthorised data |
| 10.3 Live board | Grid, table and compact views, filters, search, sort, counts, item detail panel, targeted refresh that keeps filters, scroll and unsaved input, last-updated and stale indicators, efficient for large facilities | Honest "stale" state: never claim live when sync failed |
| 10.4 Owner console | Grouped `/platform` navigation (overview, customers and facilities, pricing and subscriptions, plans and features, pilots, temporary grants, forms and templates, security and health, audit, settings); business overview from verified data; customer tables and detail panels; side-by-side plan feature matrix with locked core features, dependencies, limits, prices, setup fees, public/private markers, customer impact, unsaved-change marker, public pricing preview, before/after confirmation | Keep versioning, MFA and entitlement protections; no new support privileges; unavailable and test-mode data labelled |
| 10.5 Staff and kiosk | Speed and accessibility: large targets (44 px or more for primary controls), clear item identity, PIN pad, progress, retry, distinct success and failure screens, return deadline after collection, confirm only after the server confirms, optional haptics, kiosk privacy between users | No extra steps for collect or return |
| 10.6 Operational screens | Equipment tables and tabbed detail, QR label print previews, staff tables and role indicators, recurring-task list and timeline, inspection step-by-step form, maintenance and quarantine status groups, handover groups, 24-hour shift timeline with warnings, settings in tabs | Only sections the existing functionality supports; QR identifiers unchanged; no new rostering |
| 10.7 Reports | Charts, cards, trends, presets, legends, accessible descriptions, expandable tables, existing export | No employee scoring or new analytics; zero activity distinguished from unavailable data |
| 10.8 Website | Homepage, fictional-data interactive demo (isolated from real data), product pages with accurate previews, pricing from the canonical catalogue (no free-trial references), SEO, sitemap, social previews, link check | No invented testimonials, certifications, statistics or capabilities |
| 10.9 Interaction consistency | Hover, focus, selected, loading, skeleton, validation, unsaved-change warnings, dialogs, compact accessible notifications replacing the floating cards (safety info stays prominent), reduced-motion respected | Existing notification infrastructure |
| 10.10 Final audit | Widths 360, 390, 768, 1024, 1440, 1920 across every public, platform, manager, staff and kiosk flow; WCAG 2.2 AA checks; before and after screenshots; steps and time for critical workflows; visual regression where practical | No horizontal overflow, no serious axe violations, no performance regression against Stage 8 baselines |

Order of work: design system, manager navigation and dashboard, live board, owner console and plan builder, staff and kiosk, operational pages and settings, reports, website, interaction consistency, final audit; a checkpoint and regression run after each area. Deliverables: `docs/DESIGN_SYSTEM.md`, `docs/UX_AUDIT.md`, `docs/UI_COMPONENT_GUIDE.md`, `docs/VISUAL_REGRESSION_REPORT.md`, plus updates to the final report and release-candidate checklist.

**Already known overlap:** Stage 1.7 (mobile banner fix, empty and error states) and Stage 5 (website integration and responsive checks) will be done in their own stages; Stage 10 then redesigns on top of them rather than redoing them.

## Four readiness classes (separate evidence)

1. **Development complete:** not yet.
2. **Demonstration ready:** staging works for the stacked features; website not yet integrated.
3. **Controlled pilot ready:** blocked on owner actions (see `docs/OWNER_ACTIONS.md`).
4. **Commercial production ready:** blocked (independent security review, PIN_PEPPER rotation, Stripe, prices, legal).

## Resume point

If a session ends: check out `dev/final-programme`, read this file, continue at the first row above whose status is not Staging verified or Deferred.


## Stage 1 checkpoint (8 Dec 2026, branch dev/final-programme)

| Check | Result |
| --- | --- |
| Typecheck, lint | Clean (2 pre-existing warnings) |
| `npm test` with real Postgres 16 (`TEST_DATABASE_URL`) | 118 files, 1442 passed, 0 skipped |
| `node scripts/migration-lint.mjs` | Passed (additive, none edited) |
| `npm run build` (includes server-secret scan) | Passed |
| Browser + accessibility suite (`npm run test:e2e`) | 128 passed, 4 skipped (the same 4 as before) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Security review of Stage 1 SQL | New functions pin `search_path`, are revoked from public/anon, owner wording is owner-gated + MFA + audited; manager functions call the membership check; no table is directly writable |
| NOT done | Signed-in check of the new report, task-history, Settings and fault screens on staging data and at phone/tablet/kiosk sizes: this session has no staging manager login. The local e2e suite covers the existing pages only |


## Stage 2 checkpoint (8 Dec 2026)
Migration `20270110000100_owner_control.sql` applied to staging (privileges checked: new functions not callable by anonymous or service roles, new tables deny-all with RLS). A stray empty history entry named `owner_control` (a placeholder `select 1`, my mistake) exists on staging before the real entry `owner_control_real`; harmless, listed for the history-drift note. Real-Postgres suite 1456 passed / 0 skipped; e2e 128 passed / 4 skipped; build, lint, typecheck, migration-lint clean. Not verified: signed-in operator pages in a browser (no staging operator login in this session).

## Extension registered 8 Dec 2026: Stage 11 (product excellence and real-world validation), execute after Stage 10

Owner instruction: the final engineering quality gate before production activation. No new business functionality; find and fix defects, simplify existing workflows, validate reliability, establish release readiness. Reuse Stage 1 to 10 evidence and tests. Every earlier rule stays (production protection, additive migrations, staging only, no spending, no live services, no fabricated results). Mocked payment or e-mail is never reported as live verification; emulated devices are never reported as physical-device tests; automated timings are never reported as human usability.

| Part | Scope | Status |
| --- | --- | --- |
| 11.1 | Route-by-route audit register (every page, control, link, permission, placeholder, outdated claim) | Done as far as evidence allows: `docs/ROUTE_AUDIT.md` (86 pages; 37 browser-tested; signed-in pass not done) |
| 11.2 | Aged-care simulation: 120-bed fictional facility, 85 staff, 5 managers, 100 items, three shifts, a second isolated organisation, one 24-hour cycle with controlled timestamps | Done: `tests/db/aged-care-simulation.test.ts` (20 pass); screens not driven |
| 11.3 | Failure and recovery tests (races, duplicates, interruptions, expiry, revoked access, webhooks, downgrades, suspension, emergency controls, cross-organisation attempts) | Done: `failure-recovery.test.ts` plus existing suites mapped in `REAL_WORLD_VALIDATION_REPORT.md` |
| 11.4 | End-to-end role journeys: platform owner, facility manager, staff, new customer (mocked where external) | Partly: role journeys covered by database and unit suites; no real e-mail or Stripe; signed-in browser journeys not run |
| 11.5 | Chromium, Firefox, WebKit, mobile/tablet emulation, keyboard, slow network; separate owner-run physical device checklist | Partly: Chromium at six widths, phone/tablet/desktop projects, slow network; Firefox and WebKit configured but not run; device checklist awaits owner |
| 11.6 | Interaction counts, human usability test plan and scorecard (results pending real participants) | Done as far as possible: plan and scorecard written, results pending |
| 11.7 | Commercial consistency (site, catalogue, plan builder, checkout, limits, entitlements, GST, fees) and customer onboarding guide | Done: consistency test and onboarding guide; prices and GST await owner |
| 11.8 | Professional finishing audit (Australian English, dates, time zones, cross-midnight, terminology, e-mails, PDF/CSV, empty/loading/error states) | Partly: automated wording checks and one wording fix; no full manual read-through of every screen |
| 11.9 | Final integrated engineering and security review; independent pen test handover package (not marked done without independent evidence) | Done for internal scope; independent test not performed; pen-test handover written |
| 11.10 | One consolidated launch register (requirement, reason, status, owner, provider, one-off and recurring cost as confirmed or estimate, dependencies, verification, blocks demo/pilot/commercial) | Done: `docs/FINAL_OWNER_ACTIONS.md` |
| 11.11 | Ordered production activation playbook (19 steps) | Done: `docs/PRODUCTION_ACTIVATION_PLAYBOOK.md` |

Deliverables: `FINAL_DEVELOPMENT_REPORT`, `FINAL_FEATURE_MATRIX`, `REAL_WORLD_VALIDATION_REPORT`, `FINAL_TEST_RESULTS`, `PHYSICAL_DEVICE_TEST_CHECKLIST`, `HUMAN_USABILITY_TEST_PLAN`, `FINAL_OWNER_ACTIONS`, `PRODUCTION_ACTIVATION_PLAYBOOK`, `RELEASE_CANDIDATE_CHECKLIST`, `CUSTOMER_ONBOARDING_GUIDE`, `OWNER_OPERATING_GUIDE` (all in `docs/`). Final readiness is reported in five separate classes (engineering complete, demonstration ready, hosted staging verified, controlled pilot ready, commercial production ready), never as one percentage. After Stage 11: development freeze; only verified defects, security issues, failed acceptance criteria or approved launch blockers; next milestone is Production Activation and Controlled Customer Pilot.
