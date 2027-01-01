# Final feature matrix

Evidence levels, strictest last. **Built:** code exists. **DB-tested:** automated tests on the real migrations (emulated and real Postgres). **Browser-tested:** automated Playwright run in this repository. **Staging-applied:** migration applied to the hosted staging database and privileges checked. **Live-verified:** none, because no live service is connected. A blank in a column means not done, not "not needed".

| Area | Capability | Built | DB-tested | Browser-tested | Staging-applied | Needs an external service before it is real |
| --- | --- | --- | --- | --- | --- | --- |
| Public site | Home, pricing, about, contact, for managers, how it works, getting started, privacy, terms | Yes | n/a | Yes (axe, six widths, claims guard) | Site served from an older staging branch | Final prices, legal text |
| Accounts | Sign-up, e-mail confirmation, login, forgot and reset password, optional MFA with recovery | Yes | Yes | Partly (sign-in pages) | Yes | Real e-mail provider; hosted auth settings |
| Onboarding | Organisation and first facility, payment before access, welcome checklist | Yes | Yes (`customer-journey`, `activation`) | No signed-in run | Yes | Stripe test or live keys |
| Equipment | Register, bulk import, categories, QR labels, retire, move, warranty | Yes | Yes | Staff and label pages | Yes | Printer testing on real paper |
| Staff | Register, import, setup codes, PINs, badges, guests and agency, offboarding | Yes | Yes | Staff pages | Yes | NFC needs real phones and tags |
| Collect and return | Idempotent, race-safe, shift deadlines, handover overlap, transfers | Yes | Yes (real Postgres races) | Yes (staff, kiosk) | Yes | Physical device and Wi-Fi tests |
| Shared kiosk | Enrolment, sign-in, collect, return, tasks, idle reset | Yes | Yes | Yes | Yes | Real tablet |
| Overdue and missing | Overdue alerts, missing, recovery, auto-missing | Yes | Yes | No signed-in manager run | Yes | E-mail provider for off-app alerts |
| Faults and quarantine | Fault reporting, safety alert, holds, release, job creation | Yes | Yes | No signed-in manager run | Yes | none |
| Inspections and tasks | Plans, runs, verification, evidence photos, recurring tasks | Yes | Yes | Staff inspect and tasks pages partly | Yes | Real camera on devices |
| Maintenance | Service plans, calibration, warranty, jobs | Yes | Yes | No | Yes | none |
| Reports | Utilisation, operations report, all-facilities, presets, CSV, print to PDF, bar chart | Yes | Yes | No signed-in run | Yes | none |
| Notifications | Outbox with retries, in-app centre and bell, personal preferences, owner wording | Yes | Yes | No | Yes | E-mail or SMS provider (SMS not approved) |
| Billing | Plans, versions, checkout, webhook, lifecycle, downgrade safety, reconciliation | Yes | Yes (stand-in Stripe) | No | Yes | Stripe test key, live activation, GST decision |
| Owner console | Customers, pricing, plan builder, features, overrides, pilots, grants, audit, billing health, jobs | Yes | Yes | Signed-out refusal only | Yes | Owner login (waiting for "yes, add me") |
| System health | Health checks with thresholds, "Not configured" for unmonitored items | Yes | Yes (`health.test.ts`, snapshot function) | Signed-out refusal only | Yes | Uptime, error tracking, e-mail, backup monitoring |
| Emergency controls | Maintenance mode, pause sign-ups, optional features off, sign managers out | Yes | Yes (14 tests; returns work with all on) | Maintenance mode checked in a real server (manual) | Yes | none |
| Recovery | Backup and restore rehearsal, DR plan, incident runbook | Yes | Rehearsed locally | n/a | n/a | Paid PITR; real restore drill |
| Design | Design system, grouped manager menu, six-width audit | Yes | Menu tested | Yes (public pages and style guide) | n/a | Signed-in screen review, physical devices |
| Security | RLS everywhere, privilege catalogue, safe redirects, headers, ledger immutability | Yes | Yes | Yes (36 header checks) | Yes | Independent penetration test |

## Out of scope (not built, by design)
Docking hardware, native apps, AI analytics, payroll, clinical or resident records, medication, resident surveillance, unrestricted impersonation. The dock **allocation** logic exists as software only; no physical dock hardware is supported or sold.
