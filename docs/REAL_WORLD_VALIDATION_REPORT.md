# Real-world validation report (Stage 11.2 and 11.3)

Date: 8 December 2026. All data is fictional. No resident or clinical information exists anywhere in the test data. Everything ran on the real migrations, on an emulated Postgres (PGlite) and on a local real Postgres 16. Nothing ran against staging or production.

## 1. Aged-care simulation (`tests/db/aged-care-simulation.test.ts`, 20 tests, all pass)

| Brief | What was built / done | Result |
| --- | --- | --- |
| 120-bed facility | One fictional facility in the Australia/Sydney time zone. Bed count is not stored by the product (no resident data); it only sets the scale | n/a |
| 85 staff | 85 people: permanent and casual staff plus an agency guest who registers and sets their own PIN | Counted and asserted |
| 5 managers | 1 owner and 4 facility managers with facility access | Counted and asserted |
| 100 items | 100 items in five categories (Phone, Radio, Keys, Tablet, Pager) imported in bulk | Counted and asserted |
| AM, PM, Night shifts | AM 07:00 to 15:15, PM 15:00 to 23:15, Night 23:00 to 07:15, 10 minutes' grace | Deadlines checked |
| Second organisation | A separate organisation with its own staff and manager | Isolation checked |

### The 24-hour cycle (Wed 10 to Thu 11 March 2027, Sydney time)
| Period | Verified |
| --- | --- |
| Morning shift | 40 staff each collect a different item: all succeed, 40 open custodies, 40 distinct items. A second person scanning an item already out is refused and no staff name appears in the reply. Collections placed at 07:05 get a 15:15 deadline (the end of the AM shift). An agency guest registers, sets a PIN, collects a phone, and is refused a radio (allowed category only) |
| Routine operations | A fault is reported, the item is put in quarantine, collecting it is refused, a repair job exists. A recurring task is generated for the day, generating twice creates no duplicates, and an unfinished task is marked missed after its deadline |
| Afternoon handover | 30 AM staff return and PM staff collect the same items; the ledger never shows two holders of one item. A repeated return with the same key (double tap) produces one event. At 15:30 overdue items are found and alerts are queued for managers; a second sweep queues nothing new. A manager marks an item missing, it cannot be collected, and recovery makes it available again |
| Night shift | A 23:10 collection is due 07:15 next morning. At 02:00 the Night shift applies; at 07:05 AM takes over. On the day daylight saving ends (4 April 2027) the same Night shift ends at 07:15 local time (21:15 UTC the day before, worked out by hand). An item is not overdue at 07:20 but is at 07:30 |
| Following morning | Every item is in exactly one state; open custody equals the number of checked-out items; no item has two open custodies. The operations report runs and the audit log holds the manager actions. The ledger and audit log still cannot be edited |
| Customer separation | The other organisation's staff cannot collect these items. Its manager reads zero rows of this facility's data and cannot run its report |

### Not covered by the simulation (stated plainly)
- **The screens.** The simulation tests the database and server rules, not what a person sees. Browser checks exist for the staff, kiosk and public pages; signed-in manager screens were not browser-driven with this data.
- **Role-based allocation of equipment** (RN, EN, PCA pools). Covered by `tests/db/dock.test.ts` and `e2e/zz-dock.spec.ts`, not re-simulated here.
- **Recurring task completion on the tablet.** Covered by `tests/db/task-staff.test.ts`; it needs the real clock so it is not driven from scenario time.
- **Real notification delivery.** No e-mail provider is connected; alerts are queued and shown in the app.
- **True simultaneity.** PGlite is single-connection, so the 40 collections run one after another here. Real parallel races are tested in `tests/db/concurrency.pg.test.ts` on real Postgres, and the Stage 8 load test ran 1,000 simultaneous users against one item with exactly one winner.
- **Inspection runs** inside this scenario (covered by `inspection-runs.test.ts` and `inspection-integrity.test.ts`).

## 2. Failure and recovery

New combined tests: `tests/db/failure-recovery.test.ts` (7 pass). Each scenario in the brief and where it is proven:

| Failure | Proven by | Result |
| --- | --- | --- |
| Same item collected at once | `concurrency.pg.test.ts` (real Postgres); Stage 8 load test (1,000 users, one winner); simulation | One holder, no duplicates |
| Duplicate QR scans, repeated presses | `failure-recovery` (same key twice = one event); `integrity.test.ts` | Same answer, one event |
| Interrupted collect or return | Each action is one database transaction; a failed action leaves no event (`failure-recovery`) | Nothing half-written |
| Weak or disconnected internet | Idempotency key makes retry safe; slow-network browser test (`responsive-audit.spec.ts`) loads sign-in at about 400 kbit/s | Page loads and works; real-device Wi-Fi test awaits owner (T-01 row 16) |
| Expired authentication sessions | Operator re-authentication tests (`owner-control.test.ts`, `emergency-controls.test.ts`); revoke-sessions test | Stale code refused |
| Wrong PIN attempts | `actions.test.ts` rate limit and lockout; `failure-recovery` (wrong PIN: ok:false, nothing written) | No false success |
| Revoked staff access | `failure-recovery`; `badges.test.ts` | Collect refused; manager can force-return |
| Unauthorised direct URL | `e2e/security-headers.spec.ts` | Redirect to login, no data |
| Database timeouts | `tests/unit/job-steps.test.ts` (step timeout and isolation) | Other steps still run |
| Failed background jobs | `job-steps.test.ts`, `notification-centre.test.ts`, `/platform/jobs` | Recorded, flagged on System health |
| Failed notification delivery | `notifications.test.ts` (retries, dead letters), System health "Alerts that gave up" | Retried then flagged |
| Delayed or duplicated payment webhooks | `billing.test.ts`, `customer-journey.test.ts`, `billing-lifecycle.test.ts` | Replayed and out-of-order events change nothing. **Tested against a local stand-in, not real Stripe** |
| Subscription expiry, failed payments, downgrades | `billing-lifecycle.test.ts`, `plan-changes.test.ts` | Returns always work; new items blocked after grace; nothing deleted |
| Disabled features | `feature-catalogue.test.ts`, `owner-control.test.ts`, `emergency-controls.test.ts` | Core features (returns, history) never switch off |
| Expired temporary access | `guests.test.ts`, `dock.test.ts` | Access ends on time |
| Quarantined equipment | `asset-holds.test.ts`, simulation, `failure-recovery` | Cannot be collected; can still be returned |
| Facility suspension | `billing.test.ts`, `failure-recovery` (stacked with maintenance mode and features off) | Returns work |
| Emergency control activation | `emergency-controls.test.ts` (14), maintenance mode checked in a real server (503 for managers, 200 for the operator portal) | Staff keep working |
| Cross-organisation access | `rls.test.ts`, simulation, `failure-recovery`, `privilege-catalogue.test.ts` | None |

### Targets not achieved
- **p95 under 1 s at 1,000 users arriving in the same instant**: measured 1.6 s in the lab (Stage 8). Met up to 500. Documented as a limitation; plan capacity (FINAL_OWNER_ACTIONS I-09).
- **RPO of 1 hour**: not met without paid point-in-time recovery (FINAL_OWNER_ACTIONS I-02).
