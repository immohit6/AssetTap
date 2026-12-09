# Route-by-route audit register (Stage 11.1)

Generated from the code on 8 December 2026 (86 pages; 17 download/API routes are listed at the end). Columns say only what evidence exists. **"No" means not checked in a browser by this programme, not that it is broken.**

- **Link check:** `tests/unit/route-audit.test.ts` verifies every literal link in the app points at a real page, and that customer-facing text has no placeholders, developer terms or American spellings.
- **Signed-out behaviour:** manager and operator pages send a signed-out visitor to login and never return data (`e2e/public-pages.spec.ts`, `e2e/security-headers.spec.ts`).
- **Browser test:** the path appears in a Playwright spec (axe accessibility, layout, flow).
- **Signed-in staging check:** the `e2e/staging-*.mjs` scripts were written for this; no staging manager or owner login was available in this session, so none were run.

| Route | Area | Access | Link check | Signed-out | Browser test | Signed-in staging check |
| --- | --- | --- | --- | --- | --- | --- |
| `/` | Public | Open | Yes | n/a | Yes | No script |
| `/a/[token]` | Staff / kiosk | Staff ID + PIN / enrolled tablet | Yes | n/a | Yes | No script |
| `/a/[token]/inspect` | Staff / kiosk | Staff ID + PIN / enrolled tablet | Yes | n/a | No | No script |
| `/a/[token]/tasks` | Staff / kiosk | Staff ID + PIN / enrolled tablet | Yes | n/a | No | No script |
| `/about` | Public | Open | Yes | n/a | Yes | No script |
| `/account/payment` | Account | Sign-in flow | Yes | n/a | No | No script |
| `/contact` | Public | Open | Yes | n/a | Yes | No script |
| `/design-system` | System | Open | Yes | n/a | Yes | No script |
| `/for-managers` | Public | Open | Yes | n/a | Yes | No script |
| `/forgot-password` | Account | Sign-in flow | Yes | n/a | Yes | No script |
| `/help/getting-started` | Public | Open | Yes | n/a | Yes | No script |
| `/how-it-works` | Public | Open | Yes | n/a | Yes | No script |
| `/kiosk` | Staff / kiosk | Staff ID + PIN / enrolled tablet | Yes | n/a | Yes | No script |
| `/kiosk/enrol/[token]` | Staff / kiosk | Staff ID + PIN / enrolled tablet | Yes | n/a | No | No script |
| `/kiosk/tasks` | Staff / kiosk | Staff ID + PIN / enrolled tablet | Yes | n/a | No | No script |
| `/login` | Account | Sign-in flow | Yes | n/a | Yes | Script exists, not run this programme |
| `/maintenance` | System | Open | Yes | n/a | No | No script |
| `/manage` | Manager | Manager login | Yes | Yes | Yes | Script exists, not run this programme |
| `/manage/account/security` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/assets` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/assets/[id]` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/assets/import` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/audit` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/billing` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/billing/change` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/equipment` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/equipment/hardware` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/facilities` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/guests` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/guests/[id]` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/handover` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/history` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/jobs` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/jobs/[id]` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/kiosks` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/labels` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/maintenance` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/maintenance/runs/[id]` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/notifications` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/overview` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/plan-items` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/quarantine` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/readiness` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/reports` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/reports/all-facilities` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/reports/operations` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/settings` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/staff` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/staff/import` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/staff/import/roles` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/tasks` | Manager | Manager login | Yes | Yes | Yes | Script exists, not run this programme |
| `/manage/team` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/manage/templates` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/templates/[id]` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/manage/welcome` | Manager | Manager login | Yes | Covered by the /manage and /platform checks | No | No script |
| `/mfa` | Account | Sign-in flow | Yes | n/a | No | Script exists, not run this programme |
| `/onboarding` | Account | Sign-in flow | Yes | n/a | No | No script |
| `/platform` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | Script exists, not run this programme |
| `/platform/admins` | Platform owner | Operator login + authenticator | Yes | Covered by the /manage and /platform checks | No | No script |
| `/platform/audit` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/billing-health` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/clients/new` | Platform owner | Operator login + authenticator | Yes | Covered by the /manage and /platform checks | No | Script exists, not run this programme |
| `/platform/customers` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/email-wording` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/emergency` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/fault-categories` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/features` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/grants` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/health` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/jobs` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/login` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/mfa` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/mfa-recovery` | Platform owner | Operator login + authenticator | Yes | Covered by the /manage and /platform checks | No | No script |
| `/platform/organisations/[org]` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/pilots` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/plan-changes` | Platform owner | Operator login + authenticator | Yes | Covered by the /manage and /platform checks | No | No script |
| `/platform/plans` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/pricing` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/revenue` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/templates` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/platform/templates/[id]` | Platform owner | Operator login + authenticator | Yes | Yes | Yes | No script |
| `/pricing` | Public | Open | Yes | n/a | Yes | No script |
| `/privacy` | Public | Open | Yes | n/a | Yes | No script |
| `/reset-password` | Account | Sign-in flow | Yes | n/a | No | No script |
| `/signup` | Account | Sign-in flow | Yes | n/a | Yes | No script |
| `/terms` | Public | Open | Yes | n/a | Yes | No script |

## Download and API routes
`/auth/confirm`, `/api/plans`, `/api/jobs/notifications` (secret-protected), `/api/stripe/webhook` (signature-checked), `/api/billing/{checkout,status,portal}`, `/api/inspection-photo`, and the CSV exports under `/manage/{history,audit,reports,staff/import,assets/import}`. Authorisation for these is covered by the database and unit suites (`customer-journey.test.ts`, `billing*.test.ts`, `notification-centre.test.ts`, `security-headers.spec.ts`).

## Findings from this audit (all fixed)
| # | Finding | Fix |
| --- | --- | --- |
| 1 | Pricing page said "Hardware ... quoted separately" while its FAQ said AssetTap sells no hardware | Wording corrected; a claims test now fails if it returns |
| 2 | Manager menu was a flat row of about 20 links that scrolled sideways on phones | Regrouped into seven groups (Stage 10) with a Menu button on small screens |
| 3 | The public Business plan lists "Advanced analytics", a feature that is not built | Not a defect in behaviour (it is labelled "not yet available" and entitlement never grants it); recorded in the launch register |

## Not audited by a person
Whether each control "does what a user expects" on every signed-in manager and owner screen was **not** verified in a browser. The unit and database suites cover the behaviour behind the controls; they do not prove each button is wired on screen. This is the largest remaining gap in 11.1 and needs a signed-in pass on staging (owner action).

## Signed-in staging pass, 8 Dec 2026 (`e2e/staging-signed-in-audit.mjs`)

Run as a throwaway owner account (deleted afterwards) against the staging database, using the sample data in "My Aged care / The Oaks". Read-only. It visited the 33 manager pages that have no dynamic part, plus the first detail page of each kind found through links (asset, guest, template): **36 pages in all**.

- **Loaded without error:** 36 of 36 (HTTP 200, no error text on the page, no browser console errors, no page exceptions).
- **Accessibility (axe WCAG 2 A/AA):** 0 violations on all 36.
- **Sideways scrolling at phone width (390 px):** 3 pages, owned by the design team: Live board `/manage` (146 px too wide), Assets `/manage/assets` (159 px), History `/manage/history` (229 px).
- **Slowest:** Guests 10.3 s, Live board 8.4 s, Facilities 8.4 s. These numbers include the sandbox's long distance to the Australian database and a build run from this sandbox, so they are not a user-facing measure; re-time from Australia before judging.
- **Not covered:** facility-manager and other limited roles, pages that need a specific record state, any button that changes data, staff-facing pages (they need the service key), and the platform console. The run used the build from before the design team's latest commits; re-run after they land.

## Signed-in re-run, 9 Dec 2026 (after Codex's overflow fixes)

Same method as the 8 Dec pass: throwaway owner login on the staging demo organisation, local build of the latest `dev/final-programme`, 36 manager pages, 390 px phone width.
Result: 36 of 36 pages loaded with no errors, 0 accessibility violations, 0 pages scrolling sideways. The three earlier overflow pages (Live board, Assets, History) are fixed.
Not covered: limited roles, platform console, actions that change data. Load times are inflated by the sandbox distance to the Sydney database. The login was deleted afterwards.

