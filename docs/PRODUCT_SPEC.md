> **HISTORICAL.** This is the original pilot MVP specification (1 Dec 2026). It is kept for context and is **no longer the source of requirements**. Several decisions below were later changed: the "no Stripe / no platform dashboard / no notifications / no transfers / no multi-facility" scope (D-001) and the "staff log in with a PIN" model (D-007, D-009) are superseded. Current plan: `docs/MASTER_ROADMAP.md`. Current decisions: `docs/DECISION_LOG.md`.

# AssetTap: Product spec (Pilot MVP)

AssetTap is a B2B SaaS that tracks who has which piece of shared workplace equipment (phones, walkie-talkies, keys, tablets) across shifts. First market: Australian residential aged care.

## Decisions (not to be reopened)

1. **Scope is the pilot MVP only.** No Stripe, platform owner dashboard, notifications, custody transfers or multi-facility switching UI. The schema leaves room for them.
2. **Staff log in with a PIN, not an account.** Managers have real accounts (Supabase Auth, email + password). Floor staff are `staff` records with a 6-digit PIN, with no email and no Supabase Auth user.
3. **Two ways to transact.**
   - Phone: scan the asset QR, open `/a/[token]`, enter PIN, then Collect / Return / Report fault.
   - Shared kiosk tablet: `/kiosk`, enter PIN, see "Items you hold" (tap to return) and "Available" (tap to collect). The session then clears automatically.
4. Work happens on `feat/pilot-mvp` with a PR into `main`. Secrets are never committed. The repository is public.

## Stack

Next.js (App Router), TypeScript strict, Tailwind CSS, Supabase (Postgres + Auth via `@supabase/ssr`), zod, `qrcode`, Vitest, `@electric-sql/pglite` (with pgcrypto) to test the SQL migrations and RLS without Docker. Dependencies pinned, lockfile committed.

## Features

**Public:** landing page ("Scan. Collect. Return.", how it works, pricing "Pilot: contact us", contact email); placeholder privacy and terms pages marked DRAFT.

**Manager:** sign up and onboarding (organisation + first facility: name, time zone default `Australia/Melbourne`, overdue threshold default 12 h); live board with status filters (Available / Checked out / Overdue / Faulty / Retired), holder and time out; assets (add, edit, retire, resolve fault, rotate QR token; free-text categories); printable A4 QR label grid; staff (add, deactivate, set/reset PIN shown once, never stored in plain text); history (filter by date, asset, staff; CSV export); kiosks (create, one-time enrolment link that sets an httpOnly device cookie, revoke).

**Staff (no login):** `/a/[token]` shows the asset name and facility only, never the holder, before a valid PIN. After a valid PIN: Collect (if available), Return (if this person holds it), Report fault (optional short note). Confirmation shows the action, asset and time. Target: a collection or return in under 10 seconds.

## Data model (minimum)

`organizations`, `facilities` (org_id, name, timezone, overdue_hours), `memberships` (user_id, org_id, role owner|manager), `staff` (facility_id, display_name, pin_hash, active; unique (facility_id, pin_hash)), `assets` (org_id, facility_id, name, category, short_code, status, qr_token unique), `custody` (asset_id, staff_id, checked_out_at, returned_at; partial unique index on asset_id where returned_at is null), `asset_events` (append-only; unique (facility_id, idempotency_key)), `kiosks` (facility_id, name, token_hash, revoked_at), `pin_attempts` (facility_id, source key, created_at, success).

All timestamps are `timestamptz` (UTC), displayed in the facility's time zone.

## Security requirements (release blockers)

- RLS on every table; managers only see rows in orgs where they have a membership. Never trust an org_id or facility_id from the client.
- PIN hash = `HMAC-SHA256(PIN_PEPPER, facility_id + ":" + pin)` computed on the Next.js server; the pepper is server-only.
- All staff actions go through one `SECURITY DEFINER` Postgres function (`perform_asset_action`), granted only to `service_role`, called only from server code. One transaction: rate-limit check, resolve staff, validate state, write custody, write event, update asset status.
- Double checkout is impossible (partial unique index is the last line of defence); the loser of a race gets "already collected by someone else".
- Idempotency: a retry with the same key returns the original result and writes no duplicate.
- Append-only history: UPDATE/DELETE on `asset_events` revoked from all app roles.
- Faulty assets cannot be collected until a manager resolves the fault.
- Rate limit: 5 failed PINs per 15 minutes per (facility, IP or kiosk) plus a facility-wide ceiling; generic error that never reveals whether a PIN exists.
- QR tokens: at least 128 bits, URL-safe, rotatable; rotating invalidates the old label.
- Kiosk: session clears after each action and after 30 s idle; device token stored hashed.
- `SUPABASE_SERVICE_ROLE_KEY` and `PIN_PEPPER` are server-only; the build fails if either is referenced in client code.
- Fictional seed data only.

## Acceptance tests (automated)

1. Manager A cannot read or write any row of Org B. 2. Anonymous users cannot read any table. 3. Two concurrent collects give exactly one success. 4. Same idempotency key twice: one event, same response. 5. Return by a non-holder is rejected. 6. Faulty assets can't be collected until resolved. 7. The 6th bad PIN in the window is rate-limited even if correct. 8. UPDATE/DELETE on `asset_events` is denied. 9. A rotated QR token returns "label no longer valid". 10. Overdue respects the facility threshold and time zone. 11. Unit tests for PIN hashing, zod validators and CSV escaping (including formula injection).

## Out of scope / next

Stripe test-mode subscriptions with server-side plan limits, then custody transfers, overdue email alerts, multi-facility switching, platform owner dashboard, and staging on Vercel after approval.
