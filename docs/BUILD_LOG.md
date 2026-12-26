> **HISTORICAL log of the pilot build (1 to 2 Dec 2026).** Current status is in `docs/PROGRESS.md`; decisions are in `docs/DECISION_LOG.md`.

> Pricing follow-up (11 Dec 2026). The public comparison highlights the full plan when the published catalogue gives it additional equipment capacity or released features. The proposed Plus name, prices and inclusions are owner catalogue decisions. The frontend uses published names, fees and features directly.

> Homepage follow-up (12 Dec 2026). The public site leads with a fictional hospital shift, with a scroll-linked example screen on wide displays and inline screens on phones. It reuses the existing sample shift states. The interactive hospital and aged-care demo remains available from the hero.

> Wordmark follow-up (12 Dec 2026). The shared AssetTap logo text uses locally hosted Instrument Sans Semibold with more letter spacing. The four-tile mark and page type are unchanged. The browser test fixture now defines its fictional double-shift pair explicitly, in line with the existing shift rules.

> Customer deletion follow-up (11 Dec 2026). The customer detail page mounts the exact-name confirmation for the platform owner and uses the backend eligibility check. The Customers page displays the result after redirect. The action contract is in `docs/TEAM_HANDOFF.md`.

# AssetTap build log (pilot MVP)

Branch: `feat/pilot-mvp`. Repo state at start: only `README.md` and `AGENTS.md` on `main`; `docs/PRODUCT_SPEC.md` was referenced but missing, so it was written from the handover. `AGENTS.md` mentions Stripe test mode; the handover says no Stripe in this scope and wins.

## Verification (what was actually run)

| Check | Result |
| --- | --- |
| `npm run lint` | passes (ESLint + server-secret scan) |
| `npm run typecheck` | passes |
| `npm test` | 8 files, 100 passed, 6 skipped (the real-Postgres suite is skipped without `TEST_DATABASE_URL`) |
| `npm test` with `TEST_DATABASE_URL` (local Postgres 16) | 9 files, 106 passed |
| `npm run build` | passes; secret names found in 0 client bundle files |
| Browser run (Playwright, Chromium) | 19/19 checks on the staff flows (see below) |

Mutation checks (broke a protection on purpose, confirmed tests fail): removing the advisory lock, granting UPDATE/DELETE on `asset_events` and dropping its trigger, granting `anon` SELECT, dropping the one-open-custody index. All were caught; migrations restored.

### Not verified (be honest)

- **No real Supabase project was available.** Nothing has run against hosted Supabase: GoTrue sign-up/login, PostgREST/RPC through the real `supabase-js` stack, or `supabase db push`.
- **Manager screens are not browser-tested.** Their logic is covered at the SQL layer (RLS, membership checks) and by type-checking and build, but the pages have never been rendered with a logged-in session. Expect small bugs on first real use.
- The browser run for staff flows used a scratch stand-in for the Supabase RPC endpoint (not committed) in front of a real Postgres 16 running the real migrations. It exercised the real Next.js server actions, client components, cookies and headers.
- `seed.sql` was run in PGlite against an emulated `auth` schema; its `auth.users`/`auth.identities` inserts are untested against real GoTrue.
- Responsive/phone layout was eyeballed for the staff screens only; no automated accessibility audit was run.

## Decisions

- **One function for all staff actions** (`perform_asset_action`). Failures are *returned* (`ok:false, code`) rather than raised, so failed PIN attempts commit and the rate limiter works.
- **Rate limiting is serialised per facility** with an advisory lock. Without it, a burst of parallel guesses all passed the count check (20 guesses got through instead of 5, found by the real-Postgres test). Limits: 5 failed PINs / 15 min per (facility, source); 60 / 15 min per facility. Kiosk source is forced to the kiosk id; phone source is a hash of the request IP.
- **Idempotency**: the original response is stored on the event row and replayed. Same key by a different person is refused. Failed attempts are not cached.
- **Holder privacy**: the public `/a/[token]` page uses `public_asset_info`, which returns only asset name, facility and (to the server only) the facility id needed for hashing. After a valid PIN, someone who does not hold the item is told "someone else has this", never who.
- **All manager writes go through SECURITY DEFINER functions** that re-check membership; app roles have no INSERT/UPDATE/DELETE on any table. `staff.pin_hash` and kiosk token hashes are not selectable by any app role (column grants).
- **Reporting a fault while holding the item** returns it (closes custody) and marks it faulty, with two events.
- **Manager extras beyond the spec**, because the pilot would otherwise get stuck: `force_return` (staff left without returning), `reissue_kiosk_enrolment`. Retire closes any open custody.
- **Overdue** = checked out for strictly longer than `overdue_hours`, computed in SQL (`asset_display_status`, `asset_board` view). Time zone only affects display and date-range filtering (DST-aware helpers, tested).
- **Kiosk enrolment** requires a POST (button) so link scanners cannot burn the one-time token. Device cookie is httpOnly, SameSite=Strict, Secure in production; the hash is stored. The kiosk is re-validated on every call, so revocation is immediate.
- **Client holds the PIN in memory only**, clears the keypad on submit, resets after each action and after idle (30 s kiosk, 60 s phone).
- **Dependencies**: Next 16.4.6, React 19.3.1, TypeScript **5.9.3** (7.0.2 exists but is a rewrite; kept to a proven toolchain), ESLint **9.39.5** (npm marks it deprecated; `eslint-config-next` 16 supports 9, moving to 10 is a follow-up), Tailwind 4.3.5, Vitest 5.1.2, PGlite 0.6.1, `pg` 8.16.3 (test only). Next 16 renamed `middleware` to `proxy`; `proxy.ts` is used.

## Done (and tested)

Schema, RLS and privileges; staff-action function with rate limiting, idempotency and state rules; manager functions; kiosk enrolment/revocation; overdue view; seed; acceptance tests 1 to 11 (see `tests/`); server-secret build guard; landing, privacy/terms (DRAFT), login/signup/onboarding, live board, assets, labels, staff, history/CSV, kiosks, phone flow and kiosk flow.

"Tested" for the manager pages means the database behaviour behind them, not the rendered UI (see above).

## Security hardening pass (2 Dec 2026)

Audit of the pilot code found one material weakness and several gaps; all fixed in migration `20261202000100_security_hardening.sql` and the app layer, with tests.

- **Weakness:** a facility-wide ceiling of 60 wrong PINs per 15 minutes still allowed about 5,760 guesses a day. With only a photographed QR label (which reveals the facility), an attacker spreading guesses over many addresses could expect to hit a real PIN in about 6 days at a 30-person site. Fix: added a 100-per-24-hour facility ceiling (about 0.3% daily chance at 30 staff), a manager banner, and a manager unlock that keeps the evidence.
- **Audit gap:** PIN resets, deactivations and tablet changes were unrecorded. Added an append-only `audit_log` and an Admin log page.
- **Unbounded table:** `pin_attempts` now purges rows older than 30 days during normal traffic.
- **IP spoofing:** rate-limit source now uses the right-most `x-forwarded-for` entry.
- **Headers:** added CSP, HSTS (production only), COOP.
- **Operations:** structured server error logging without PINs; `robots.txt`; helper functions pin `search_path`; CI workflow (lint, typecheck, tests with a real Postgres service, build, audit); Dependabot; `SECURITY.md`.
- Hosted-Supabase check of migrations 1 and 2 (earlier): 9/9 tables with RLS, no anon/service_role table grants, `pin_hash` unreadable, staff-action function callable only by `service_role`. Advisor findings were INFO/WARN and expected (see `docs/COMMERCIAL_READINESS.md`).
- Not changed: PIN-only identity remains the central product risk; see `docs/COMMERCIAL_READINESS.md`.

## Bulk staff import (2 Dec 2026)

Managers can upload an `.xlsx` or `.csv` with Employee ID and Name (or First name + Last name) at `/manage/staff/import`.

- **Flow:** upload, preview (nothing saved), confirm, then a one-time PIN sheet (on-screen, CSV download, print). The PIN sheet is built in the manager's browser from the server's response; the server never stores or re-serves PINs.
- **Safety:** columns are found by header name (no guessing); any bad row blocks the whole import; max 500 rows and 1 MB; rows are re-validated on the server when confirming (the browser is not trusted); Employee IDs must match a strict pattern (so `=cmd|...` is rejected); re-uploading is safe (existing Employee IDs are skipped, case-insensitively); PIN collisions are redrawn automatically; one audit entry per import.
- **Library choice:** `read-excel-file` (0 audit findings). The popular `xlsx` (SheetJS) npm package is stale at 0.18.5 with known vulnerabilities, so it was deliberately not used. Parsing runs server-side only (0 hits in the client bundle). Only the first sheet is read.
- **Owner decision (2 Dec 2026): staff sign in with their Employee ID.** The owner chose this knowing the trade-off (it was offered alongside "Employee ID + own PIN" and "random PIN"; the recommendation was not to use the ID as the secret). Implemented as: one masked sign-in box accepting an Employee ID *or* a 6-digit PIN (case-insensitive, hashed with the same HMAC formula, so existing PINs keep working); the import offers "Employee ID" (default) or "random PIN"; "Reset PIN" on the Staff page switches a person to a random PIN if their ID is ever shared.
- **Guard rails kept:** IDs must be at least 4 characters to be used as a sign-in and may not contain spaces; an ID that equals someone else's PIN is reported as a conflict; per-source, per-facility and daily limits, the manager banner/unlock and the audit log all still apply.
- **Accepted risk, in numbers:** Employee IDs are on badges and rosters and are often sequential. With 30 staff and 4-digit sequential IDs (1,000 possible values), about 3% of guesses hit a real person; the limits allow roughly 100 wrong guesses a day per facility, so an attacker who can scan a QR label and knows the ID format will probably impersonate *someone* within a day. Managers would see the wrong-attempt banner, but the daily cap then also blocks real staff until a manager unlocks. The history will name the person whose ID was used, not the attacker. This weakens the central promise ("who had it") for sites that choose ID mode; random-PIN mode remains available per import.
- **Recommended later:** Employee ID + a self-chosen short PIN (two factors, per-person lockout instead of per-facility). Not built.
- **Verified:** 25/25 browser checks (masked box, ID in capitals/lowercase, box clears on submit, kiosk), 41 parser/import tests, database sign-in tests with IDs, collision handling.
- **Not tested:** the import screens in a browser (they need a logged-in manager session). The parser, the retry/skip logic and the database function are covered by 41 automated tests.
- **Known limits:** PINs are shown once; if the browser closes before they're saved, reset PINs individually. No "update existing people from the sheet" mode (existing IDs are skipped). Excel may drop leading zeros from numeric ID cells; the page tells managers to format the column as Text.

## Production database (2 Dec 2026)

A separate `assettap-prod` Supabase project in **Sydney (ap-southeast-2)** was created by the owner and migrated with all four migrations in order (no seed data). A structural fingerprint (tables, columns, indexes, constraints, RLS policies, triggers, all 28 functions, table/column grants and who can execute which function) was computed on both the test and production projects and matched exactly. Security advisor: no errors; the only warnings are the expected manager-callable SECURITY DEFINER functions (each checks membership) and `pin_attempts` having RLS with no policies (intentional).

Operational notes: the migrations were applied through the Supabase API, not the CLI, so the project's migration history uses API-generated versions rather than the repo's file names. Apply future migrations the same way, or run `supabase migration repair` before using `supabase db push`. The earlier Tokyo "ASSET TAP" project is test-only; delete or pause it before real data goes anywhere near it.

## Not done / known gaps

- Stripe, platform owner dashboard, notifications, custody transfers, multi-facility switching UI (by design).
- Editing facility settings (time zone, overdue threshold) after onboarding; managers can only set them at onboarding.
- Inviting additional managers; no un-retire; no staff audit log (only asset events are logged).
- Password reset / email change flows for managers.
- CSV export is capped at 10,000 rows; history page shows 200.
- No browser tests for manager screens; no CI workflow yet.
- Landing page contact email is a placeholder (`hello@assettap.example` in `lib/site.ts`).

## Risks

1. **PIN-only identity.** A PIN identifies a person (unique per facility), so anyone who learns a PIN can act as that person. Mitigations: HMAC with server-only pepper, rate limits, per-person history. A 6-digit space is small; the rate limit is what protects it. Consider a longer PIN or a second factor for sensitive sites.
2. **Facility-wide ceiling can lock out real staff.** 60 wrong PINs in 15 minutes, or 100 in 24 hours, pauses all PIN entry at that facility (the cost of stopping distributed guessing). Managers now see a banner and can unlock in one click (audited).
3. **Client IP trust.** The phone rate-limit key comes from `x-forwarded-for`. Behind a proxy that does not overwrite it, attackers could spoof new sources (the facility ceiling still applies). Confirm the host's header behaviour before go-live.
4. **Pepper loss or change** invalidates every PIN. Back it up like a database password.
5. **Public repo.** No secrets are committed; `seed.sql` contains a dev-only pepper and demo passwords for fictional data, which must never be run against a real project.
6. **Unproven against hosted Supabase** (see above), including default-privilege behaviour. The migrations revoke defaults explicitly and tests emulate Supabase's defaults, but run the suite and a manual smoke test on a real free project first.
7. **Physical labels** can be photographed and reused; rotating the token invalidates the old label immediately.
8. Privacy and terms pages are placeholders and need legal review. Staff names and timestamps are personal information under Australian privacy law; get advice before real pilots.

## Next (after this PR)

Stripe test-mode subscriptions with server-side plan limits, custody transfers, overdue email alerts, multi-facility switching, platform owner dashboard, staging on Vercel after approval.

## Public website redesign (3 Dec 2026)

- Rebuilt the homepage around the staff handover workflow, an illustrative manager equipment board and indicative per-facility pricing (A$129 monthly or A$1,290 annually). Multi-site pricing is handled by enquiry.
- The new styles are scoped to the homepage. The hero is an AI-generated care-station image, served through Next.js image optimisation.
- Pricing and GST treatment need owner approval before launch. The pilot CTA uses the manager signup route while the configured contact address is a placeholder.
- Local checks passed: lint, typecheck, production build and 167 tests. The six real-Postgres tests were skipped without a local database. Reviewed the built homepage at 1440px and 390px viewport settings, checked keyboard focus, pilot and login navigation, and verified responses for all linked public routes.

## Public pages and owner console (3 Dec 2026)

- Added dedicated How it works, For managers, Pricing, About us and Contact us pages. Pricing is A$129 per month or A$1,290 per year per facility. Enquiries go to admin@assettap.com.au. Manager login follows the existing facility route.
- The owner console at `/admin` manages public website content, facility names, time zones and overdue thresholds, and organisation manager access. A manager must have a confirmed account before assignment. Membership changes and website and facility edits are audited without adding direct data access to app roles.
- To enable the console, apply migration `20261203000100_platform_admin.sql` through the project's normal migration process and set `ASSETTAP_PLATFORM_OWNER_ID` to the confirmed owner's Auth user ID in the server environment. Without an owner ID, the console returns 404. Ordinary managers continue using `/login`.
- Local lint, typecheck, production build and tests passed (175 tests passed, six real-Postgres concurrency tests skipped). Browser checks covered all five public pages, current-page navigation, mobile pricing and the enquiry and manager-login links. Owner access and platform mutations were tested locally without changing the live Supabase project.

## Platform console and guest form (8 Dec 2026)

- The platform console shares the manager area's responsive grouped navigation. Each role sees the same destinations it had before. Console forms use the shared colours and clearer field styling.
- The guest form explains that AssetTap assigns the Employee ID and displays it with the setup code. The guest page shows a retry message if guest staff or equipment information could not load.

## Shift walkthrough (8 Dec 2026)

- The public website follows a fictional radio through collection, overdue handover and return. The example is interactive and uses fixed sample information.
- The Live board puts overdue, faulty and missing counts before the equipment list. Narrow displays stack the item, holder and due time in the same row.
- The staff QR and tablet screens bring the equipment and next action forward. Confirmation uses the recorded time in the facility's time zone.

## Assets and History on phones (9 Dec 2026)

- Both pages use stacked equipment and event rows on narrow screens and retain their desktop tables. Search, filters, QR label selection and CSV links use their existing routes.
- The pages distinguish a failed load from an empty result. The signed-in staging audit is the remaining recheck.

## Shared frontend design (9 Dec 2026)

- Unified the public, account, staff, manager and platform areas with a shared wordmark, lighter workspace surfaces, and consistent form and heading styles. The public navigation opens from a compact menu on phones.
- Applied the staff frame to inspections, tasks and tablet setup. Added loading views for staff and platform routes and a retry view for the console.
- Stacked wider reports, inspection history, admin records and platform lists into labelled rows on narrow screens. Existing queries, permissions, forms and links are retained.

## Public website interactions (9 Dec 2026)

- Visitors can collect a fictional radio, see it at handover, return it on the sample shared tablet and replay the shift. The example runs in the browser.
- Pricing shows the smallest listed plan with room for a visitor's equipment count, using the existing public catalogue. All plans and the monthly and annual options remain available for comparison.

## Public healthcare positioning (9 Dec 2026)

- The homepage, search descriptions, manager overview and pricing now identify hospitals and aged care as the equipment tracking audiences. Contact, demo and onboarding wording refers to healthcare facilities.

## Homepage navigation polish (9 Dec 2026)

- Made the sample shift the main homepage action, kept contact beside it, and tightened the layout on phones.
- Clarified which links lead to staff workflows, the manager view and plan sizing. The lower contact button now identifies the pilot enquiry.

## Ink blue and sea glass (9 Dec 2026)

- Applied the selected colour direction to the public website. Ink blue carries headings and the wordmark, teal marks primary actions, and sea glass frames the shift demo and pricing. Amber continues to identify overdue equipment in the demo.

## Hospital and aged care sample shifts (9 Dec 2026)

- The homepage demo follows a ward phone at a sample hospital or a floor radio at a sample aged care facility. Staff and manager views share the same shift, so visitors can compare collection, overdue handover and return without restarting. All sample data and interactions stay in the browser.

## Commercial frontend completion pass (9 Dec 2026)

- Kept the current integration implementations after comparing the PR #31 squash on main. Used the existing action contracts for shift settings, staff transactions and plan publishing. Recorded remaining contract and staging checks in the team handoff.

## Ink-blue public header (10 Dec 2026)

- Applied the selected ink-blue header to the public website. Enlarged the AssetTap mark and wordmark and used sea glass for the manager login button. The phone menu keeps the same links and larger touch targets.

## Plan feature controls (10 Dec 2026)

- Moved plan feature editing ahead of price comparison. Added text-labelled on/off switches, visible plan names on save buttons and a separate location for changes that apply to every public plan. Current feature locks, permission checks and save actions still apply.

## Stable plan feature layout (10 Dec 2026)

- Kept the feature editor's status in a consistent, full-width row. On and Off labels take equal space, and feature cards size to the space inside the editor.

## Shared AssetTap palette (10 Dec 2026)

- Applied the public site’s ink blue, sea glass, teal and cool white across account, manager, owner, staff and shared-tablet screens. Consolidated colour values in the shared stylesheet and kept operational status colours distinct.
- Made the workspace sidebar group labels larger and extra bold, including Today, Equipment and People in the manager area.
- Added ink-blue backgrounds with bold white text to workspace navigation group headings on desktop and mobile.
- Updated public hover, focus and selected states, buttons and icons to use blues. Replaced the green background in the For managers equipment photo with blue-grey and kept all equipment visible in the crop.

## Checkout, plan changes and staff passkeys (10 Dec 2026)

- Added a checkout order summary and secure Stripe hand-off for owners, including billing period, setup fee and renewal. Plan upgrades display Stripe’s amount due today and hold confirmation if the quote is unavailable.
- Added inline plan hints, limits, team requests and restricted-account payment guidance. Preserved the selected Live board status, enabled six shift rows and improved shift selector contrast.
- Built phone passkey sign-in, setup, removal and recovery with Employee ID and PIN available. Added manager counts and switch-off confirmation. Recorded signing limits and device tests in the team handoff.

- Fixed the manager welcome page’s Get started button. It uses ink-blue text on white and a white keyboard focus outline against the dark panel.
- Fixed text reflow on the manager welcome page. Checklist controls move beneath their descriptions when the column is narrow, and the welcome links can wrap inside the panel.

## Legal website pages (10 Dec 2026)

- Replaced the website’s Privacy Policy and Terms of Service placeholders with full, table-free review drafts. The pages render the source Markdown and show a draft notice.
- Checked customer-facing wording against the repository’s data handling and payment flows. Documented unresolved decisions about provider locations, retention, GST, contracting details and versioned acceptance in the legal publication review.
- Added separate legal agreement and optional promotional-email checkboxes to signup and pre-Stripe checkout. Both show a preview while recording is pending. The backend contract is in the team handoff.

## Locked-feature upgrade dialog (10 Dec 2026)

- Added a dismissible dialog with a blurred backdrop for locked manager features. The plan and interval links lead to the existing price review. Equipment safety controls remain directly accessible.
- Clarified the next-invoice credit on downgrades and recorded the card-refund policy questions for backend and the owner.
