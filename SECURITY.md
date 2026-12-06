# Security policy

## Reporting a vulnerability

Please do **not** open a public issue. Email **hello@assettap.example** (placeholder: replace with a monitored
security mailbox before launch) with a description and steps to reproduce. We aim to acknowledge reports within
2 business days. Please give us reasonable time to fix an issue before disclosing it.

Never include real staff or resident data in a report.

## How the system protects data (summary)

- Tenant isolation: row level security on every table; managers only see their organisation; writes go through
  SECURITY DEFINER functions that re-check membership.
- Staff sign in with an Employee ID (identifies, not secret) and a separate 6-digit PIN. PINs are never stored: `HMAC-SHA256(PIN_PEPPER, org:employee-id:pin)` computed server-side; the pepper is server-only. First PINs are chosen with a manager-issued one-time setup code (hashed, 7-day expiry). Obvious PINs are refused.
- All staff actions run through one database function (single transaction, idempotent, race-safe, audited).
- Wrong-attempt limits: 5 per 15 min per ID and source, 15 per 15 min per ID across labels, 20 per source for labels and 40 for a tablet. No facility-wide lock; managers see an alert and can unblock a person. Errors are identical for a wrong PIN and an unknown ID.
- Append-only history (`asset_events`) and admin audit log (`audit_log`).
- Secrets: the service-role key and PIN pepper are server-only; the build fails if they reach client code.
- Security headers: CSP, HSTS, frame denial, no-referrer on QR pages.

See `docs/COMMERCIAL_READINESS.md` for known gaps and the pre-launch checklist.
