# Launch blockers

> **8 Dec 2026: superseded by `docs/FINAL_OWNER_ACTIONS.md`.** This file is kept as history.


Updated 6 Dec 2026. Each item says who can clear it. "Owner" items need an account, a payment or a decision that only you can give. Nothing here has been changed on production.

## Blocks the controlled pilot (Gate 2)

| # | Blocker | Why it matters | Cleared by |
| --- | --- | --- | --- |
| 1 | Production Supabase is on the free plan with **no backups** | No database rollback exists; restore has never been drilled on hosted | Owner: upgrade plan; then a restore drill (Claude can run it once the plan is upgraded) |
| 2 | Production `PIN_PEPPER` was generated in a chat session | Treated as exposed. Rotate **before** any real customer | Owner approval; rotation steps in `PRODUCTION_RELEASE_PLAN.md` |
| 3 | Production is 35 migrations behind (it has the first 5 of 40) | None of the security fixes exist there | Owner approval of the upgrade runbook |
| 4 | `main` has no branch protection; secret scanning and Dependabot alerts not confirmed | Anyone with write access can change production code unreviewed | Owner: GitHub settings |
| 5 | No transactional email provider | Verification, password reset and invitations rely on Supabase's built-in sender (heavily rate-limited); none of the billing emails exist | Owner: choose provider (paid service) |
| 6 | No combined website + app release candidate | Passing separately proves nothing about the merged result | Owner approval for a **temporary integration branch** |
| 7 | No independent security review | Required before public launch; strongly advised before a pilot with real staff names | Owner: engage a reviewer |
| 8 | No hosted two-organisation acceptance run yet | Local tests are not hosted evidence | Claude (see `STAGING_ACCEPTANCE_TESTS.md`) |
| 9 | Monitoring, uptime, job-failure alerts not set up | A failed daily job would go unnoticed | Owner accounts; Claude can wire hooks |
| 10 | Legal documents not reviewed by an Australian lawyer; four of the eleven asked-for documents not yet drafted | Cannot claim compliance | Owner: lawyer; Claude: drafts |

## Blocks public launch (Gate 3) only

Real Stripe test-mode run (needs your Stripe test account); approved prices and GST treatment; account recovery and subscription lifecycle emails; customer offboarding rehearsal; independent assurance; a finished pilot.

## Website integration analysis (no merge performed)

Method: dry-run `git merge-tree` of `dev/commercial-programme` with `codex/public-website` (`6a152c5`). Nothing was changed in either branch.

- **Textual conflicts (4):** `.env.example`, `app/robots.ts`, `proxy.ts`, and `app/page.tsx` (website deletes it, the app modifies it).
- **Schema collision:** the website adds `supabase/migrations/20261203000100_platform_admin.sql`; the app already has `20261203000100_integrity_patch.sql` at the same version, and its own platform-operator tables in later migrations. Two migrations at one version break ordering and the migration lint. Needs an owner decision on which platform-administration model survives.
- **Admin interface:** the website adds `/admin` (login, actions, `lib/platform-owner.ts`, `lib/supabase/admin.ts` using a server key); the app has `/platform` with MFA-required, counts-only operators. Two privileged consoles is a security concern, not just a tidy-up. Recommendation: keep `/platform`, retire `/admin` unless it does something `/platform` cannot.
- **Catalogue:** the website reads the canonical catalogue (good) and has fallback prices. Fallback prices must be removed or clearly marked, or they become a second source of truth.
- **Routes/design:** the website uses `(marketing)` route group and `app/marketing.css`; no obvious route clash besides `/` and `/robots`. Design tokens not compared in detail.
- **Proposed plan (needs your approval):** create `integration/rc1` from the app branch, merge the website branch there, resolve the four files and the admin question, run the full suite plus a website claim audit (no physical docks advertised), publish a Vercel preview, then decide. Neither development branch is touched.

## Integration branch result (6 Dec 2026, owner approved the branch and `/platform`)
`integration/rc1` = app branch (`083f998`) + `codex/public-website` (`6a152c5`). The website branch itself was not touched. Resolutions: kept the app's `proxy.ts`, `robots.ts` and `.env.example` (the website's `ASSETTAP_PLATFORM_OWNER_ID` dropped); the website's marketing home replaces the app's old `app/page.tsx`; **the website's `/admin` console, `lib/platform-owner.ts`, its tests and its colliding migration `20261203000100_platform_admin.sql` were removed from the integration branch only** (owner chose `/platform`). Consequence: the website's editable-content feature (hero text, founder story, contact email) is gone; marketing pages fall back to their built-in defaults when the settings function is missing. That fallback file still contains legacy prices (129/1290) that no page displays; remove or keep is for ChatGPT to decide.
Combined results (local, real Postgres 16): typecheck clean; lint 0 errors; migration lint passed; `npm test` 852 passed; build passed; e2e 105 passed. No physical dock wording and no "$" prices appear in the marketing pages (grep). Not yet done: a browser pass over the marketing pages on phone/tablet/desktop, a hosted preview of the combined branch, a line-by-line claims audit.
