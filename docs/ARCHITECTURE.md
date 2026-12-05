# AssetTap architecture (as built, verified 2 Dec 2026)

Everything here was checked against the code in `main` at commit `1b1cac1` and against the production database. Where something is a limitation or gap it is called out under **Limits**. Planned changes live in `docs/MASTER_ROADMAP.md`.

## 1. System overview

```
 Staff phone (QR scan)        Kiosk tablet            Manager browser
        |                         |                         |
        v                         v                         v
   /a/[token]                  /kiosk                  /manage/*  (+ /login /signup /onboarding)
        \_______________  Next.js 16 on Vercel (region syd1)  _______________/
                 server actions / route handlers / proxy.ts (session refresh)
                   |                                      |
        service_role client                     per-user client (cookies, RLS)
        (staff + kiosk actions only)            (manager actions and reads)
                   \________________  Supabase (Sydney)  ________________/
                        Postgres 17: RLS + SECURITY DEFINER functions
                        Supabase Auth (managers only)
```

- **Frontend/back end:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4. All data access is server side (server components, server actions, two route handlers). The browser never talks to Supabase directly.
- **Database:** Supabase Postgres. The only schema is `public` plus Supabase's `auth`. Migrations in `supabase/migrations/` (four so far, applied in filename order).
- **Two kinds of caller, two kinds of privilege:**
  - Managers: Supabase Auth session (email + password). They read through RLS and write through manager functions granted to `authenticated`.
  - Staff and kiosks: no accounts. The server calls functions granted **only** to `service_role` with an HMAC hash of what the person typed. The service-role key exists only in Vercel server env.

## 2. Routes

| Route | Who | Notes |
| --- | --- | --- |
| `/`, `/privacy`, `/terms` | public | Static. Privacy/terms are DRAFT placeholders. |
| `/login`, `/signup`, `/onboarding` | public / signed in | Server actions in `app/auth-actions.ts`, `app/onboarding/actions.ts`. |
| `/a/[token]` | staff (public URL, secret token) | Shows asset name + facility only until sign-in succeeds; never the holder. `Cache-Control: no-store`, `Referrer-Policy: no-referrer`. |
| `/kiosk`, `/kiosk/enrol/[token]` | kiosk device | Device cookie `kiosk_device` (httpOnly, SameSite=Strict). Enrolment is a POST so link scanners cannot burn the one-time token. |
| `/manage` (board), `/manage/assets`, `/manage/assets/[id]`, `/manage/labels`, `/manage/staff`, `/manage/staff/import`, `/manage/history`, `/manage/history/export`, `/manage/kiosks`, `/manage/audit` | managers | Gated by `proxy.ts` (redirect to login) and by `getManagerContext()` in each page/action. |
| `robots.txt` | public | Disallows `/manage`, `/a/`, `/kiosk`, `/onboarding`. |

`proxy.ts` (Next 16's renamed middleware) refreshes the Supabase session cookie and redirects unauthenticated requests for `/manage` and `/onboarding`. Real authorisation is re-checked server side on every page and action.

## 3. Data model

Ten tables, all with RLS enabled. App roles have **no** INSERT/UPDATE/DELETE on any table; writes happen only inside `SECURITY DEFINER` functions.

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `organizations` | Customer | |
| `facilities` | Care home / site; `timezone`, `overdue_hours` | `(id, org_id)` unique; overdue 1..720 |
| `memberships` | Manager ↔ organisation; role `owner`, `org_admin`, `facility_manager`, `viewer` (migration `20261204000100`; before it: `owner`/`manager`). `facility_grants` scopes the last two to facilities; `role_permissions` is the single permission matrix | PK `(user_id, org_id)`; user FK to `auth.users` |
| `staff` | Floor staff: `display_name`, `employee_ref` (optional), `pin_hash`, `active` | `unique(facility_id, pin_hash)`; `unique(facility_id, lower(employee_ref))` |
| `assets` | Equipment: name, category, `short_code`, `status`, `qr_token` | status in available/checked_out/faulty/retired; `qr_token` unique, >= 32 chars (192 bits) |
| `custody` | Who holds what, `checked_out_at`, `returned_at` | **partial unique index: one open row per asset** |
| `asset_events` | Append-only ledger incl. replayable `response` | `unique(facility_id, idempotency_key)`; update/delete/truncate blocked |
| `kiosks` | Tablets: hashed device token, hashed one-time enrolment token, `revoked_at` | |
| `pin_attempts` | Sign-in attempts for rate limiting; `cleared_at` when a manager unlocks | purged after 30 days (opportunistic) |
| `audit_log` | Append-only manager/admin actions with actor email | update/delete/truncate blocked |

Composite foreign keys `(x_id, facility_id)` / `(facility_id, org_id)` make cross-tenant rows impossible even through a bug. Views `asset_board` and `event_log` are `security_invoker` (caller's RLS applies). `asset_display_status()` derives *overdue* (checked out longer than `overdue_hours`).

### Functions (28 in `public`)

- **`service_role` only (staff/kiosk path):** `perform_asset_action` (lookup/collect/return/report_fault), `public_asset_info`, `kiosk_by_device`, `enrol_kiosk`.
- **`authenticated` (managers; each checks `_require_permission(org, facility, permission)`; before M2.1 it was `_require_member`):** `create_organization_with_facility`, `create_asset`, `update_asset`, `manager_asset_action` (resolve_fault/retire/rotate_qr/force_return), `create_staff`, `create_staff_bulk` (<= 500), `set_staff_pin`, `set_staff_active`, `create_kiosk`, `reissue_kiosk_enrolment`, `revoke_kiosk`, `facility_pin_status`, `clear_pin_lockout`.
- **Needed by RLS/views:** `is_org_member`, `asset_display_status` (execute for `authenticated`).
- **Internal (no role can execute):** `_fail`, `_new_qr_token`, `_new_short_code`, `_require_member`, `_pin_limits`, `_actor_email`, `_audit`, and the two immutability trigger functions.
- Every function pins `search_path`; default privileges and `PUBLIC` execute are revoked; `anon` can execute nothing. Verified identical on a Postgres test run and on production (structural fingerprint).

## 4. The staff action path (the product's core)

`perform_asset_action(action, credential_hash, idempotency_key, source_key, qr_token | kiosk_id [+ asset_id], note)`

1. Validate inputs. Resolve the target (asset by `qr_token`, or kiosk by id and not revoked). A rotated/unknown token returns `label_invalid` before any PIN logic.
2. Take a per-facility advisory lock (serialises attempts so parallel bursts cannot slip past counters).
3. Rate limit: wrong attempts per source (5 / 15 min), per facility (60 / 15 min), per facility per day (100 / 24 h). Cleared-by-manager attempts are ignored. ~2% of calls purge attempts older than 30 days.
4. Resolve the person by `credential_hash` (active staff, same facility). Generic error otherwise.
5. Lookup returns state relative to that person (never names another holder). Kiosk lookup returns "held by you" and "available".
6. Actions lock the asset row, re-verify the QR token, replay the stored response if the idempotency key was already used by the same person, then apply rules (collect only if available; return only by holder; fault by holder or on an available item; faulty/retired cannot be collected) and write custody + event + status in one transaction. A unique-index violation is converted to "already collected".
7. Failures are **returned**, not raised, so failed attempts commit and count.

**Credentials (M2.2):** two parts. The Employee ID identifies a person (`people.employee_ref`, unique per organisation, case-insensitive, not secret) and a separate 6-digit PIN authenticates. The PIN hash is `HMAC-SHA256(PIN_PEPPER, "pin:v1:" + org_id + ":" + employee_id + ":" + pin)`, computed in Node and stored in `people.pin_hash` with a `pepper_version`; the database never sees a PIN. A person's first PIN is chosen with a one-time setup code a manager issues (`issue_setup_code`; code hashed the same way in its own domain, expires in 7 days, single use). `staff` rows are the facility assignment and point at a `people` row. Existing credentials migrated to state `legacy`: they cannot collect or return until a setup code is issued. Failure counters live in `pin_attempts` (with the tried ID as `subject`): per ID and source 5/15 min; per ID across public (QR) sources 15/15 min; per source 20/15 min for labels and 40/15 min for a tablet. There is no facility-wide lock; the facility sees an alert. Tablets and labels use separate source keys, so label flooding cannot lock a tablet, and one person's typos never block a colleague.

## 5. Manager path

`getManagerContext()` (React-cached per request) = Supabase `getUser()` + the user's first facility (RLS decides what exists). Pages run independent queries in parallel; the wrong-PIN banner streams in a `Suspense` boundary. Sign-up uses Supabase email + password with email confirmation; onboarding calls `create_organization_with_facility` (one organisation per user).

Spreadsheet import (`/manage/staff/import`): `.xlsx` (via `read-excel-file`) or `.csv`, 1 MB / 500 rows, header-name column detection, whole-file validation, server-side re-validation on confirm, per-facility case-insensitive Employee ID uniqueness, safe re-upload (existing IDs skipped), audit entry per import.

## 6. Security controls in place

Tenant isolation (RLS + composite FKs + membership checks), hashed credentials with server-only pepper, one open custody per asset, idempotency, append-only ledgers, rate limiting with manager visibility and unlock, kiosk hardening (hashed tokens, httpOnly cookie, instant revoke, session wipe on action and 30 s idle), QR tokens 192-bit and rotatable, server-only secret guard in the build, CSP (frame-ancestors none, object-src none, connect-src self), HSTS, nosniff, COOP, noindex on private routes, CSV formula-injection neutralisation, zod validation on every action, structured error logging without PINs/tokens, CI with real-Postgres tests and `npm audit`. Details: `SECURITY.md`.

## 7. Environments and delivery

| | Production | Staging | Test (old) |
| --- | --- | --- | --- |
| App | Vercel project, `assettap.vercel.app`, from `main`, region `syd1` | **does not exist** | n/a |
| Database | Supabase `assettap-prod`, Sydney | **does not exist** | Supabase "ASSET TAP", Tokyo (test only) |

CI (`.github/workflows/ci.yml`): on every PR and push to `main`: `npm ci`, lint (+secret scan), typecheck, tests (with a `postgres:16` service for the concurrency suite), build, `npm audit --audit-level=high`. Vercel deploys `main` automatically. Actions are pinned by tag, not commit SHA. Dependabot runs weekly.

## 8. Limits and known gaps (verified)

- **Staff sign-in strength (after M2.2).** Two parts (ID + PIN) with per-person and per-source limits and no facility-wide lock. A 6-digit PIN is still short: it relies on the limits and on the pepper. A person can be temporarily blocked on labels by someone guessing their ID from many places (15 minutes, never on a tablet). Self-service PIN change, kiosk device-cookie rotation (S-17) and pepper-version migration are still open.
- **One facility per manager context.** `getManagerContext` takes the first facility; one organisation per user; no facility switcher; `staff` belongs to exactly one facility.
- **Roles:** `owner` and `manager` are identical in practice; no facility-scoped permissions, no read-only role.
- **Manager account lifecycle missing:** no password recovery, MFA, invitations, session controls.
- **Not in production yet (built on the programme branch): custody transfers, shifts, due dates/grace, missing-equipment state, maintenance and inspections, analytics. Condition photos are not built.** Overdue is a single per-facility threshold.
- **No notifications or scheduled jobs; no transactional email** (only Supabase's rate-limited built-in auth email).
- **No billing, plan limits, platform-owner dashboard, support tooling.**
- **No error/uptime monitoring** (Sentry setup pending a fresh handoff code); logs are console JSON in Vercel.
- **No error/not-found pages** (`error.tsx`, `global-error.tsx`, `not-found.tsx` absent).
- **No browser or accessibility tests in the repo.** Earlier Playwright checks lived outside the repository and are gone.
- **Production migration history** was applied through the Supabase API, so recorded versions differ from the repo's filenames (see `docs/DEPLOYMENT.md`).
- Foreign keys on the composite columns have no covering indexes (Supabase advisor, INFO; irrelevant at current size).
