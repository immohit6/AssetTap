# Security review (launch programme)

Started 6 Dec 2026. This is an engineering review of the repository and its tests. **It is not an independent security assessment**; one is still required before public launch (LAUNCH_READINESS B-09). "Reviewed" below means Claude read the code or tests and ran them; "Not reviewed" means not looked at in this programme.

## 1. Dock findings (owner's list of eight)

Migration `20261231000800_dock_security_review.sql`. Tests were written first and seen failing for findings 1-3 (7 failures before the migration, 112 of 112 dock tests after). Applied to **staging only** on 6 Dec 2026; checked there: the new function exists, the trigger exists, three docks that had ever had a controller are marked secured, the anonymous role cannot execute the new function. Production unchanged.

| # | Finding | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Secured dock must stay secured when its controller is revoked/replaced | **Defect confirmed and fixed.** Revoking made `_asset_secured` false, which reopened QR collection, automatic release and the older software-only dock functions. Now the dock keeps `secured_at` from its first controller; only the audited `dock_unsecure` (right: manage allocation, reason required, no live controller, no open claim) ends it | DB tests "finding 1" (4); real-Postgres tests |
| 2 | Random phones only for people working as PCA | **Defect confirmed and fixed.** An RN with a leftover PCA designation got random phones. Rule now: a current acting responsibility decides; otherwise every current designation must be PCA. Needs owner confirmation of the "acting up" reading (OWNER_ACTIONS D4) | DB test "finding 2" |
| 3 | Generic docks must not become mixed | **Defect confirmed and fixed** (trigger + retype check, serialised with an advisory lock). Existing mixed docks, if any, are not rewritten | DB test; real-Postgres race test |
| 4 | DECT/Android separation in app and DB | DB already enforced it for typed docks; the app form now offers only compatible phones. Not browser-checked | DB tests; `phonesForDock` in the equipment page |
| 5 | QR alone never confirms custody of secured equipment | Collect by QR, short code or asset id refused (also after revoke). Manager paths (`manager_transfer`, `force_return`) are authenticated and audited, they do not use QR. Staff hand-over only moves a phone that is already out | DB test "finding 5" |
| 6 | Uncertain hardware states block automatic allocation | Verified by existing tests (needs-reconciliation holds the claim; stale telemetry hides the phone). Not new code | dock tests listed in LAUNCH_READINESS B-05 |
| 7 | Return needs presence, identity, closed door, relock | Verified by existing test | B-06 |
| 8 | Controller credentials, counters, single-use commands | Verified; new real-Postgres tests: 20 simultaneous identical counters accepted once; six simultaneous registrations, one wins; revoke racing reports; two handset types racing into one generic dock | `tests/db/concurrency.pg.test.ts` (4 new, **written after the fix, not before**; they pass, they did not catch a defect) |

Limits: everything here is simulated hardware. No real controller exists, so replay, tamper and physical-bypass behaviour of real devices is untested.

## 2. Wider review status

| Area | Status |
| --- | --- |
| Tenant and facility isolation, RLS, function privileges | Reviewed: structural fingerprint and attack script on staging (187 checks, 3 Dec). Not re-run since the 6 Dec migrations |
| Operational roles never grant admin rights | Reviewed: separate permission table (RBAC tests); the new dock functions use `manage_allocation` (owner and granted facility managers only; org admins, coordinators and viewers refused in tests) |
| Employee ID/PIN, rate limiting, lockout | Reviewed in tests (credentials, hardening); not load-tested |
| NFC | Reviewed in tests; not tested on a real device |
| Manager MFA | Reviewed; browser-proven on staging 3 Dec for owners/admins |
| Kiosk enrolment/revocation | Reviewed in tests |
| Idempotency, concurrent collection | Reviewed; real-Postgres tests |
| Audit/ledger integrity | Reviewed; append-only triggers and privileges tested; upgrade rehearsal checks (56 of 56) |
| Secrets | Build secret scan passes; production pepper exposure is an open blocker |
| CSV injection, uploads, zip bombs | Parsers and `lib/zip-guard.ts` exist with unit tests; not independently reviewed |
| Account recovery | Manager password recovery depends on Supabase Auth email (unconfigured); staff PIN reset by setup code is tested |
| Data export/delete | Tested locally and covers new dock tables; hosted run not done |
| Dependencies | CI runs `npm audit --audit-level=high`; re-run at release |
| Cross-organisation attack on the newest tables | Dock tests include cross-facility and cross-organisation refusals; hosted attack run pending |

## 3. Known gaps and cosmetic issues
- Equipment page says "Not managed (anyone may collect)" even when the set-up switch is on (text comes from the database; behaviour is correct).
- Test-only `tp` variable lint warning.
- Five empty "Check dock" test docks remain on staging.

## 4. Support access (least privilege) - design notes, not implemented
- Customer provisioning today: the owner is created by the customer's own signup; AssetTap operators use a separate MFA-required console that shows counts only (migration 18/25). I read the design notes but have not re-audited every operator function in this programme.
- Production database access by AssetTap staff through the Supabase dashboard is unaudited by the application. Recommendation: no standing access; time-limited, customer-approved, logged support sessions via a dedicated audited function; record the business reason. Needs owner decision (LAUNCH_READINESS B-10).


## 5. Critical fixes review (6 Dec 2026, D-051)
- **Operator held customer ownership (fixed).** `platform_create_client` used to make the operator an `owner` member of each client organisation. It no longer does.
  - Existing cases are listed by `platform_operator_memberships()`: one on staging, none on production. They are **not** removed automatically.
  - Remediation: the platform owner confirms the client's own owner exists, then removes the operator's membership with an audited SQL change.
  - Customer login now refuses platform-staff accounts, so that leftover membership can't be used through the customer area.
- **Platform portal.** Separate sign-in (`/platform/login`). Non-staff are signed out with a generic message and the attempt is logged.
  - The database requires listed + verified authenticator + aal2 for every platform function.
  - The service administrator role is least-privilege.
  - A fresh code (amr totp within 10 minutes) is required for staff changes and MFA decisions in the database. It is required for client set-up in the app.
  - Robots.txt no longer names `/platform`.
- **Unpaid access.** Enforced in the database helpers (`my_orgs`, `orgs_with_permission`, `facilities_with_permission`, `_require_permission`, `_require_member`, `my_permissions`), so row security and every manager function refuse an unpaid organisation. Only `manage_billing` is allowed.
- **Sign-up account enumeration (accepted trade-off).** The sign-up form says when an email is already registered, as the owner asked. Mitigations:
  - throttling per IP (10 / 15 min) and per email (5 / hour) through hashed keys;
  - the lookup function is service-role only;
  - forgot-password always gives the same answer.
- **Optional customer MFA.** Lower assurance for customers who choose not to enrol, by owner decision.
  - Anyone with an authenticator must use it.
  - Platform staff always must.
  - Recovery requires a human identity check, a fresh code and an audit entry (`docs/RUNBOOK_MFA_RECOVERY.md`).
- **Supabase advisor (staging, after applying):** the same three known notes only (security-definer functions callable by signed-in users, by design; a table with RLS and no policies, by design; leaked-password protection off, an owner setting).
