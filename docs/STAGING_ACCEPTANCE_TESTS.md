# Staging acceptance tests

Staging = Supabase project `assettap-staging` (Sydney), fictional data only. Honest split between **hosted runs actually performed** and **planned**.

## Performed on hosted staging (evidence exists in `docs/DEPLOYMENT.md` and scripts)
| Date | What | Result |
| --- | --- | --- |
| 3 Dec | All migrations through 14 applied via API; structural fingerprint equals local build; behavioural smoke test | Pass |
| 3 Dec | Cross-organisation attack script (`e2e`/scripts), later 187 checks | Pass |
| 3-5 Dec | Browser checks as owner and five role accounts, axe WCAG 2 A/AA | Pass, no violations |
| 6 Dec | Dock migrations 100-700 applied; hardware, stations, roles-import screens driven by browser as a facility manager, 11 of 11 steps, axe clean | Pass |
| 6 Dec | Migration 800 applied; structure checked by query (see SECURITY_REVIEW) | Applied; **no browser or behavioural run yet** |

Not performed on hosted: the staff collect/return flow with real devices, Stripe, email, phone/tablet screen sizes for manager pages, the new `End secured use` and filtered-bay screens.

## Planned two-organisation run (status: Not started)
Setup: two organisations; each with two facilities; owner, org admin, facility manager (granted/not granted), coordinator, maintenance; EN/TL, RN, PCA, agency worker; dedicated and pool phones; three shifts; one active, one expired trial, one restricted subscription.

| # | Scenario | Expected |
| --- | --- | --- |
| 1 | Org A manager reads/writes Org B facility, staff, asset, dock, controller | Refused everywhere |
| 2 | Facility manager without grant opens another facility | Refused |
| 3 | PCA random phone; RN/EN/TL ask for random phone | Only PCA served |
| 4 | RN with historical PCA role | No random phone |
| 5 | Two PCAs collect the same phone concurrently | One wins |
| 6 | Dedicated phone unavailable | Clear message, no random phone |
| 7 | Duplicate request, replayed idempotency key | One effect |
| 8 | Wrong PIN repeatedly | Lockout, same message as unknown user |
| 9 | Expired session on manager page | Redirect to sign-in |
| 10 | Revoked kiosk; revoked controller | Refused; secured dock stays secured |
| 11 | Expired trial / failed payment | Returns still work; new assets blocked |
| 12 | Duplicate/invalid/out-of-order Stripe events (test mode) | **Partly run** (6 Dec 2026, see Stripe test-mode record). Database-backed end-to-end flow still not run |
| 13 | Failed email delivery | Retries logged: **blocked** (no provider) |
| 14 | App and database version mismatch | Friendly error, no raw database text |
| 15 | Internet interruption during collect | Retry is safe |
| 16 | Missing equipment and recovery | Auto-missing then recover |

Record results here with date, who ran it and hosted vs local.

## Stripe test-mode record (6 Dec 2026, run by Claude in the cloud sandbox, Stripe test account, not hosted app)

Ran for real against Stripe test mode, using the app's own billing code:
- Created 3 products and 6 AUD prices (Essential/Standard/Plus, monthly and annual: 990, 9900, 1990, 19900, 3990, 39900 cents).
- Created a Checkout Session for each of the six prices; totals were correct.
- Created a Customer Portal session.
- Created test subscriptions; the app's event parser read the real created/updated/deleted events correctly; webhook signature verification passed a round trip.

Not run: the database-backed flow (no staging service-role key here), paying in a browser (checkout.stripe.com is not allow-listed), a real past_due path (needs a Stripe test clock).

Gaps found (not fixed, need owner decisions or approval): payment-failed and incomplete subscriptions are ignored by design (past_due only arrives through subscription updates); quantity changes are not carried into the database; automatic tax is off until decision D6 (prices, GST, consent wording).
