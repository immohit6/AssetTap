# Security policy

## Reporting a vulnerability

Please do **not** open a public issue. Email **hello@assettap.example** (placeholder: replace with a monitored
security mailbox before launch) with a description and steps to reproduce. We aim to acknowledge reports within
2 business days. Please give us reasonable time to fix an issue before disclosing it.

Never include real staff or resident data in a report.

## How the system protects data (summary)

- Tenant isolation: row level security on every table; managers only see their organisation; writes go through
  SECURITY DEFINER functions that re-check membership.
- Staff sign-ins (a 6-digit PIN or an Employee ID) are never stored: `HMAC-SHA256(PIN_PEPPER, facility_id:sign-in)` computed server-side; the pepper is server-only. Note: Employee IDs are guessable by nature; see `docs/COMMERCIAL_READINESS.md`.
- All staff actions run through one database function (single transaction, idempotent, race-safe, audited).
- Wrong-PIN limits: 5 per 15 min per source, 60 per 15 min and 100 per 24 h per facility, with manager visibility
  and unlock. Generic errors that never reveal whether a PIN exists.
- Append-only history (`asset_events`) and admin audit log (`audit_log`).
- Secrets: the service-role key and PIN pepper are server-only; the build fails if they reach client code.
- Security headers: CSP, HSTS, frame denial, no-referrer on QR pages.

See `docs/COMMERCIAL_READINESS.md` for known gaps and the pre-launch checklist.
