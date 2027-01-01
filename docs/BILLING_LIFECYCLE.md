# Billing lifecycle (verified against code and tests, 8 Dec 2026)

Everything here is test mode / mock data. No live Stripe, no real payment, nothing sent.

| State | How it is reached | New equipment, staff, facilities | Collect, return, fault report, handover | Features |
| --- | --- | --- | --- | --- |
| none (pilot) | No billing record | Allowed, no limits | Always works | All switched-on features |
| incomplete | Checkout started, first payment not confirmed | Not unlocked | Always works | Plan features not unlocked |
| active | Stripe confirms payment | Within plan limits | Always works | Plan features, grants, organisation overrides |
| past due | A payment failed | Allowed for the grace period, then blocked (`_billing_grace_days`) | Always works | Plan features stay during grace, then locked |
| cancelled | Subscription ended | Blocked | Always works | Locked (core features stay) |
| suspended | Owner action only (`platform_set_suspension`), never by a Stripe event | Blocked | Returns work; new collections follow the suspension rules in `customer_activation` | Locked |
| legacy trial expired | Old data only (AssetTap offers no trial) | Blocked | Always works | Locked |

Order of evaluation for a feature is in `20270110000100_owner_control.sql`. Downgrades never delete anything: items above the new allowance are paused, still returnable, and an upgrade restores them (`tests/db/plan-changes.test.ts`).

Safety guarantees tested: replayed and out-of-order Stripe events change nothing (`tests/db/billing.test.ts`); a later event never lifts a suspension; no card data is stored.

## Reconciliation (new in Stage 3)
`/platform/billing-health` (owner only) shows each organisation's billing state and what it blocks, and on request reads Stripe's subscription list (read-only) and reports differences: missing, unknown, status, plan, interval, paid-until, duplicate subscriptions. It changes nothing; you decide. Not yet run against a live or test Stripe account: this environment has no Stripe key for staging. Logic is covered by `tests/unit/billing-reconcile.test.ts` and the read client by `tests/unit/stripe-list-subscriptions.test.ts` (mocked HTTP).


## Plan upgrades are charged immediately (D-091)
An in-app **upgrade** invoices the prorated difference at once (credit for unused days on the old plan, charge for the remaining days on the new one) and Stripe refuses the change if the payment fails, so the bigger plan is never unlocked unpaid. A **downgrade** or same-level change puts the credit or charge on the next invoice. "What would it cost today?" comes from Stripe's invoice preview (`quoteUpgrade`, read-only). Collecting and returning equipment is never affected.
