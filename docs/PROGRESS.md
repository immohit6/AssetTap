# Progress

Single source of truth for "what is done, what is next, what is blocked". Update at the end of every milestone. Plan: `docs/MASTER_ROADMAP.md`. Findings: `docs/RELEASE_READINESS.md`. Decisions: `docs/DECISION_LOG.md`.

**Current position (2 Dec 2026):** Wave A (M1.3, M1.2, M1.4, M1.5) is complete in the repository on branch `dev/commercial-programme`. **Stopped for owner review**: nothing is merged, nothing deployed, and migration `20261203000100` IS applied to production (approved), but the app code that goes with Wave A is not merged or deployed. Wave B and later need approval (decision O-1).

## Completed

### Pilot MVP and production foundations (before the programme)

| What | Evidence |
| --- | --- |
| Staff collect/return/fault via QR and kiosk; manager board, assets, QR labels, staff, history/CSV, tablets | PR #1 (merged) |
| Security hardening: daily wrong-attempt cap, manager lockout banner/unlock, append-only admin audit log, retention purge, CSP/HSTS, CI with real Postgres, Dependabot, `SECURITY.md` | migration 3, PR #1 |
| Spreadsheet staff import (xlsx/csv, 500 rows, preview, re-upload safe) and Employee ID sign-in | migration 4, PR #1 |
| Production database: new Supabase project in Sydney, all four migrations applied, structural fingerprint identical to the tested build | `docs/DEPLOYMENT.md` |
| Production hosting on Vercel (`assettap.vercel.app`), region pinned to Sydney; DB call latency 703 ms to 26 ms; page round trips cut from about 9 to about 4 | PR #8 (merged) |
| Live-site verification via headers, a browser run and Supabase logs | this session |

### Programme Phase 1 (audit and plan)

| What | Evidence |
| --- | --- |
| Repository audit against real code, not documentation | `docs/ARCHITECTURE.md` |
| Test baseline and dependency check (173 tests pass; 0 vulnerabilities; 6 open Dependabot PRs triaged) | `docs/RELEASE_READINESS.md` |
| GitHub Actions reviewed (green; gaps listed) | T-8 |
| Production database reviewed read-only (Sydney, healthy, RLS on all tables; plan tier and backups could not be verified) | `docs/DEPLOYMENT.md` |
| Two independent read-only reviews (SQL and application code); every claim cross-checked against the code | findings register |
| Conflicting documentation identified and reconciled | this commit |
| Marketing website branch (draft PR #9) reviewed in an isolated worktree: lint pass, **typecheck and production build fail (MK-1)**, 167 existing tests pass, 12 browser checks failed on the branch as committed, 4 accessibility scans pass with the proposed fixes; Vercel's own preview for the PR also failed | `docs/MARKETING_REVIEW.md` |
| Billing architecture designed against the marketing contract (design only; nothing implemented) | `docs/BILLING_ARCHITECTURE.md` |
| Memory documents created: `CLAUDE.md`, `ARCHITECTURE`, `MASTER_ROADMAP`, `PROGRESS`, `DECISION_LOG`, `RELEASE_READINESS`, `DEPLOYMENT` | this branch |

## Wave A (approved 2 Dec 2026): in progress

| Milestone | Status | Evidence |
| --- | --- | --- |
| **M1.3** database integrity patch (migration `20261203000100_integrity_patch.sql`) | **Done and applied** to the Tokyo test project and to production (owner approved 2 Dec 2026; verified afterwards, see `docs/DEPLOYMENT.md`) | 19 new tests, each seen failing first; 2 new real-Postgres concurrency tests (without the patch: 8 parallel sign-ups created 8 organisations and the collect/return storm raised 4 constraint errors; with it: 1 organisation, 0 errors). Full suite: 194 passed (173 before). |
| **M1.2** client bug fixes | **Done in the repository** (browser regression tests for B-1 to B-4 arrive in M1.4; until then these four are verified by reading the code and type checks only) | B-1 (PIN sheet screen is rebuilt from scratch when cleared), B-2 (one idempotency key per action), B-3 (late replies for an earlier person are dropped), B-4 (focus follows each step; "about to clear" warning; scrolling counts as activity; sign-in box stays focusable while checking), B-5 (leading-zero warning, 2 tests), B-7 (`data as never` removed), B-8 (`error.tsx`, `global-error.tsx`, `not-found.tsx`), S-14 (spreadsheet that expands past 20 MB or 200 files is refused before unpacking, 4 tests incl. a 60 MB bomb), S-15 (banners use fixed codes, 4 tests). Full suite 196 passed, 8 skipped; lint, typecheck, build pass. |
| **M1.4** in-repo browser and accessibility tests | **Done in the repository** (CI job added; not yet seen running on GitHub) | 19 browser tests x 3 screen sizes (phone, tablet, desktop) = 57 passing: QR collect/return, someone-else view, wrong ID, invalid label, shared tablet (sign-in, collect, auto-clear, idle warning), lost-reply retry (B-2), late reply after reset (B-3), focus and idle warning (B-4), axe WCAG 2.x A/AA scans of every staff step and public page, no horizontal scroll, 404 page, address text never shown (S-15). The B-2, B-3 and B-4 tests were each seen **failing on the old code** and passing on the new. **Not covered:** B-1 (PIN sheet screen) and all manager pages, which need real sign-in (staging, M1.6). |
| **M1.5** CI hardening | **Done in the repository; NOT yet seen running on GitHub** (workflows can only be proven by a real run on the pull request) | Every GitHub Action pinned to a verified full commit hash (looked up from the public repositories, not guessed); new `Security` workflow: CodeQL (`security-extended`), gitleaks secret scan, dependency review on pull requests, weekly schedule; CI now also runs the browser tests and a migration check (`scripts/migration-lint.mjs`: additive only, existing migrations never edited, 4 tests); Dependabot ignores TypeScript and `@types/node` major bumps and groups the Playwright packages. |

## Wave B (approved 2 Dec 2026): in progress

| Milestone | Status | Evidence |
| --- | --- | --- |
| **M2.1** roles and permissions (migration `20261204000100_rbac.sql`) | **Done in the repository, NOT applied to any hosted database** | 28 new database tests: every manager function against 7 kinds of person (owner, administrator, facility manager with and without a grant, viewer, outsider), row-level security scoping per facility, audit-log scoping, role-change rules, `manager` to `org_admin` data migration. Full suite 234 passed on real Postgres. The interface hides buttons a role cannot use. |
| **M2.2** credential redesign (migration `20261205000100_credentials.sql`) | **Done in the repository, NOT applied to any hosted database** | Employee ID + separate PIN, manager-issued setup codes (`/manage/staff`, import sheet), legacy credentials switched off until a code is issued, per-person and per-source limits with no facility-wide lock, two-step sign-in and setup screens on labels and tablets. Tests: database 147 (incl. 14 credential tests), real-Postgres parallel counters (exact: 5, 15 and 20), 81 browser tests (27 x 3 screen sizes) including setup flow, typo isolation, accessibility. Full suite 250 passed. **Production impact when applied:** every existing staff member (1 test person today) must be issued a setup code; old PINs and Employee-ID sign-ins stop working. |
| **M2.4** ledger privacy and admin log (migration `20261206000100_ledger_privacy.sql`) | **Done in the repository, NOT applied to any hosted database** | Staff names no longer stored in `asset_events.response` (joined at read time; one-off scrub of old copies); `anonymise_staff` removes a deactivated person's name and Employee ID everywhere while every event, time, asset and the order of events stays exactly as it was (tested); append-only triggers still refuse everything else, even with the redaction switch on (tested for edits, deletes, other columns, every app role); admin log gets filters (what, dates) and CSV export; every action has a plain-English label (tested against the database's allowed list). 9 new database tests. |
| **M3.1** shifts and due dates (migration `20261207000100_shifts_due.sql`) | **Done in the repository, NOT applied to any hosted database** | Up to 6 shifts per facility (overnight allowed, overlap refused), due rule "N hours" or "end of the shift collected in", grace period, due time worked out once at collection in the facility's own time zone and stored; overdue = past due plus grace. 17 new tests with hand-computed UTC expectations: day/evening/night, boundaries, overnight before and after midnight, start and end of daylight saving (7 and 9 real hours), shifts ending in the skipped/repeated hour, another time zone, fallback, edits not moving equipment already out, grace edges, validation, permissions, audit, back-fill of existing custody. New Settings page and "Due back" column on the live board (manager pages are not browser-tested until staging exists). **Behaviour change:** lowering the hours later no longer re-flags equipment already out. |
| **M3.2** direct hand-overs (migration `20261208000100_transfers.sql`) | **Done in the repository, NOT applied to any hosted database** | A holder offers an item to a colleague by Employee ID; it stays with the giver until the colleague, signed in with their own PIN, accepts; acceptance moves custody in one step (old holding closed and new one opened at the same instant, new due time). Offers expire after 30 minutes, can be declined or cancelled, and end automatically when the item is returned, reported faulty, force-returned or retired. Manager can move an item directly (audited). One pending offer per item enforced by a unique index. Phone and tablet screens, history shows "from/to" the other person. No names are written into the permanent record. Tests: 20 database tests, 2 real-Postgres parallel tests (parallel offers allow exactly one; accept/return/cancel/decline racing 8 rounds never leave two holders or a stale offer), 9 new browser tests (3 x 3 sizes) with accessibility scans. Limits: initiated by the giver only (a receiver cannot "request" an item yet); the 30-minute window is fixed. |
| **M3.5** missing equipment and recovery (migration `20261209000100_missing.sql`) | **Done in the repository, NOT applied to any hosted database** | New "missing" status: a manager marks an item missing (holding closes at that moment, any hand-over offer ends, history keeps who last held it) and later records it as found, "checked and fine" or "damaged" (goes to faulty). Staff cannot collect, hand over or report a fault on a missing item; its label says to see a manager; it is not offered on the tablet. Board filter and badge. 9 new tests (permissions, state machine, custody integrity). **Not done:** automatic flagging of long-overdue items as missing: that needs the scheduled-jobs plumbing (M7.2). |
| **M3.8** equipment import, search and paging (migration `20261210000100_asset_import_reports.sql`) | **Done in the repository, NOT applied to any hosted database** | Spreadsheet import of equipment (Name, optional Category; same safe file reader as staff import; preview first; skips existing name+category; refuses names starting with = or @; 500 per upload; all-or-nothing; audited); equipment list now searches (name, code, category), filters by status and pages 50 at a time, counted by the database; new indexes. Tests: 7 parser tests including 2,000 random-grid fuzz runs, 5 database import tests, paging tested over 5,000 items (every page in order, no repeats or gaps), parameter-cleaning tests. NFC guidance on the labels page. **Not done:** the live board is still one unpaged list (fine to a few hundred items; its paging follows); label sheet sizes beyond A4 3-up. |
| **M3.9** usage reports (same migration) | **Done in the repository, NOT applied to any hosted database** | Reports page and CSV: busiest items, idle equipment, by category, by shift, by day, for any range up to 400 days, all in the facility's time zone (hours are clipped to the range and split across real local days; hand-overs are not counted as extra collections). 7 database tests with hand-computed expectations (clipping, midnight splits, shifts, "No shift", idle vs out-all-night, permissions, other organisations) and 6 unit tests for the date range. |
| **M3.3 + M3.4** notification queue and overdue/fault alerts (migration `20261211000100_notifications.sql`) | **Built and tested; emails are NOT sent: no provider is connected, and nothing is applied to any hosted database** | Alerts are off for every facility until a manager turns them on (Settings). A sweep queues one message per person per event (de-duplicated by a unique key): overdue past due plus grace to managers; still out after the escalation time to owners only; fault reports. Recipients are owners and administrators plus facility managers granted that facility; viewers get nothing; people can switch kinds off. Messages carry item, facility, times and a link, never staff names, notes or PINs. The queue leases rows (a crashed worker loses nothing), retries at 1/5/15/60/240 minutes and gives up after 6 tries (dead letter). A protected job route (`POST /api/jobs/notifications`, secret `CRON_SECRET`) sweeps then drains, and queues without sending while no provider exists. 15 database tests (time-travel across due, grace, escalation; idempotent re-runs; permissions; backoff schedule), 2 real-Postgres parallel tests (8 workers never share a message, 200 of 200 delivered once; 6 parallel sweeps queue no duplicates), 12 unit tests with an in-memory mailbox (templates, header-injection safety, secret-free errors, failure handling, bearer-secret check). **To go live (M7.1/M7.2):** connect one e-mail provider in `lib/notifications/sender.ts`, set `CRON_SECRET`, and schedule the job (every 5 minutes). Unsubscribe links in the mail body are not built yet (preferences live in Settings). |
| M2.3 manager auth lifecycle | **Held** | Password recovery and invitations need the e-mail sending domain (O-7); MFA and session controls can only be proven against a real Supabase Auth project, which needs staging (O-2/M1.6). Nothing started. |
| M1.6 staging | **Partly done**: you approved it. Staging database `assettap-staging` (Sydney) created, all 13 migrations loaded in order and smoke-tested (details in `docs/DEPLOYMENT.md` section 7). The old Tokyo test project was paused to make room on the free plan. Fictional pilot data loaded and structure verified identical to the local migration build (3 Dec). Still to do: Vercel staging environment, comparison with production. | Nothing has been applied to production. Eight migrations (20261204 to 20261211) are still pending there. |
| M7.1 email, M7.2 jobs | **Held**: need a sending domain and email account (O-7) | |
| M7.3 Sentry | **Held**: needs a fresh handoff code (O-9) | |
| **M5.1** design system and app shell | **Done in the repository** | Tokens (`app/globals.css`), components in `components/ui/` (Alert, Badge, Button, Card, PageHeader, Field with linked label/hint/error, EmptyState, Skeleton), one definition of the five message tones, menu with a "you are here" marker, manager-area error page, reduced-motion support, and a living style guide at `/design-system` (hidden from search). 6 unit tests and 3 browser tests (x 3 screen sizes), accessibility scan clean. Existing screens moved onto the components where it was a like-for-like swap (banners, status badges, import alerts); the rest move over as each is redesigned in Wave E. Colours unchanged (the marketing palette is aligned in M5.8). |

## Next (after the owner approves the plan)

Wave A, in this order: **M1.3** database integrity patch (migration 0005, failing tests first) → **M1.2** client bug fixes (stale PIN sheet, per-action idempotency keys, idle race, focus, error pages) → **M1.4** in-repo browser and accessibility tests → **M1.5** CI hardening. Then pause and report before Wave B.

## Blockers and owner actions

| ID | Item | Blocks |
| --- | --- | --- |
| O-1 | Approve the plan | all implementation |
| O-2 | Approve staging environment (Supabase + Vercel) | M1.6, Stripe, manager e2e |
| O-3 | Confirm production Supabase plan, backups, PITR | M1.6, go-live |
| O-4 | Rotate production `PIN_PEPPER` (exposed in a chat transcript) | go-live |
| O-5 | Repository visibility (currently public) | none |
| O-6 | Enable branch protection, secret scanning, Dependabot alerts | none |
| O-7 | Sending domain + transactional email account | M2.3 recovery emails, M3.3, M6.5, M7.1 |
| O-8 | Stripe test-mode account and keys (in secrets, never in chat) | M6.3 |
| O-9 | Fresh Sentry handoff code when asked (expires in 5 minutes). The earlier attempt reached Sentry successfully but the code had expired. | M7.3 |
| O-10 | Pricing assumptions | final plan table |
| O-11 | Condition-photo policy | M3.6 |
| O-12 | Custom production domain (before printing real labels) | M9 |
| O-13 | Legal review | go-live |
| O-14 | Marketing site: fix MK-1 to MK-3 on `feat/marketing-website`, decide plan limits and GST wording, optionally allow a Vercel preview of a fixed copy | marketing merge, M5.8 |

## Environment notes for the next session

- The agent environment `assettap` allows these extra hosts: `assettap.vercel.app`, `sentry.io`, `us.sentry.io`, `cli.sentry.dev`, `release-registry.services.sentry.io`, `ghcr.io`, `pkg-containers.githubusercontent.com`. Sentry hosts can be removed if Sentry is abandoned.
- A local Postgres 16 for the real-Postgres suite is started with `pg_ctl` from `/var/tmp/assettap-pg` on port 54329 (ephemeral; recreate if the container is new).
- Browser end-to-end checks must use a proxy-aware Chromium (`proxy: { server: process.env.HTTPS_PROXY }`) and the CA bundle already trusted by the browser store.
- The Sentry CLI installer needs `NODE_USE_ENV_PROXY=1` to reach Sentry through the sandbox proxy.
