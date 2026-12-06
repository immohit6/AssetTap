# Billing architecture (Stripe, test mode only)

Status: **DESIGN. Nothing is implemented**: no Stripe code, dependency, key, table or route exists yet. Implementation is roadmap milestones M6.2 (plans and entitlements) and M6.3 (Stripe), after the owner approves the plan. Live payments stay off until the owner approves.

This design is coordinated with the integration contract written by the marketing-website author in `docs/MARKETING_BILLING_HANDOFF.md` on branch `feat/marketing-website` (draft PR #9; not yet in `main`). Its plan keys (`starter`, `professional`, `business`) and intervals (`monthly`, `annual`) are adopted verbatim so both efforts share one vocabulary. Review of that branch: `docs/MARKETING_REVIEW.md`.

## 1. Contract alignment (marketing contract points 1 to 8)

| # | Contract says | This design | Verdict |
| --- | --- | --- | --- |
| 1 | Billing belongs to the organisation; subscription selection lives in the authenticated manager billing flow | Org-level `/manage/billing`; permission `billing:manage` held by `owner` only (roles arrive in M2.1) | Adopted |
| 2 | Server-only checkout action; plan key + interval; owner authorised from the verified session; org derived on the server; Price IDs from server config; never trust a displayed amount, URL, price id or org id from the client | Server action takes only `planKey` and `interval` (zod enums). Org id from `getManagerContext`. Price IDs from env `STRIPE_PRICE_<PLAN>_<INTERVAL>` (six variables), validated at boot | Adopted |
| 3 | Official pinned Stripe SDK after dependency review; hosted subscription Checkout; test credentials only; fixed application origin for return URLs; reject live keys and live events in staging; no local card collection | Same. Boot refuses `sk_live_` unless `BILLING_LIVE_ENABLED=true` **and** environment is production (default false; needs owner approval). Webhook rejects any event whose `livemode` does not match the environment. Return URLs built only from `APP_URL`. SDK added with a dated dependency-review note in `docs/DECISION_LOG.md` | Adopted |
| 4 | Durable org-to-customer mapping; transaction-level reservation plus Stripe idempotency against duplicates; redirect is not proof of payment; webhook signature over raw body; dedupe event IDs; out-of-order handling; reconcile with Stripe; atomic entitlement changes enforced server side | Tables in section 3. Reservation = partial unique index (one open reservation per org) inside the checkout transaction. Idempotency key per reservation id. Webhook uses `request.text()` for the signature check. After every relevant event the handler fetches the live subscription from Stripe and writes state only if newer. Nightly reconcile job (M7.2). Entitlement change and billing event written in one transaction | Adopted |
| 5 | Portal needs an authorised owner; Stripe customer derived from the trusted mapping; cancellation or failed payment must never block returning equipment; no identifiers exposed across tenants | Portal session created only for the caller's own org mapping. Billing tables are readable only through an owner-only view that omits Stripe ids. **Staff operations are never blocked by billing** (section 4) | Adopted, strengthened |
| 6 | One shared plan registry and an authenticated billing route before wiring pricing CTAs; do not pass price choices into signup until it supports validated intent | Registry in section 2. Optional **non-authoritative hint** `?plan=&interval=` on `/signup`: validated against the registry, held in a short-lived first-party cookie, used only to pre-select on the billing page after sign-up and onboarding. A hint can never start a charge. Needs the sign-up change in M2.3, so until then CTAs stay plain `/signup` | Adopted with a concrete mechanism |
| 7 | Isolated Supabase and Stripe test resources; test list (wrong tenant, unauthenticated, non-owner, forged price, repeat checkout, replayed or invalid webhook, expired subscription, out-of-order event, payment failure, refund/cancel, return while restricted) | Section 6 maps every item to a test, plus extras | Adopted |
| 8 | Owner approves commercial terms, Stripe account verification, support address, privacy/terms, live deployment | Listed as owner decisions O-8, O-10, O-13 in the roadmap; no live mode without approval | Adopted |

## 2. Single plan registry

One source of truth for what a plan is, shared by the marketing pages, the billing UI and database enforcement.

- **`lib/billing/plans.ts`** (no secrets; importable by server and client): for each plan key: name, summary, interval prices as **integer cents in AUD** (never floating point; the marketing file's `278.40` becomes `27840`), `annualDiscountPercent`, GST treatment (`exclusive` or `inclusive`, owner decision), entitlement limits (assets, facilities, staff, kiosks) and a feature list where each feature has `status: "shipped" | "planned"`. The "(planned)" label on pricing cards is **derived** from that status, so it disappears when a feature ships and not before.
- **Database `plans` and `plan_entitlements`**, seeded by migration from the same values, so SQL functions enforce the limits. A CI drift test fails if the registry and the seeded rows disagree.
- Stripe Price IDs are **never** in the registry or the database: server environment only.
- `components/marketing/plans.ts` becomes a thin adapter over the registry (display formatting only).

## 3. Data model (design)

| Table | Purpose |
| --- | --- |
| `plans`, `plan_entitlements` | Plan definitions and limits |
| `billing_accounts` | One row per organisation (unique org id): `stripe_customer_id` (unique), `status` (`none`, `trialing`, `active`, `past_due`, `cancelled`, `suspended`), `plan_key`, `interval`, `current_period_end`, `trial_end`, `cancel_at_period_end`, `grace_until`, `version` |
| `checkout_reservations` | One open reservation per organisation (partial unique index), with the Checkout Session id (unique) and expiry; prevents duplicate subscriptions |
| `stripe_events` | `event_id` primary key (dedupe), type, `livemode`, received/processed times, outcome |
| `billing_events` | Append-only billing history (state transitions, linked event id) shown to owners |

No card data is stored or handled. RLS: owners read their organisation's billing through a view that omits Stripe ids; no tenant can see another's rows; writes only through server-side functions.

## 4. State machine and entitlements

States: `none` → `trialing` → `active` ⇄ `past_due` → `cancelled`; `suspended` is set only by a platform administrator (M6.1). Webhook events handled: `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.trial_will_end`, and refund/dispute events recorded in history.

**Safety rule (recommended; owner to confirm, O-10): billing never blocks staff operations.** Collect, return, transfer, fault report and manager "mark returned" always work in every billing state, including `cancelled` and `suspended`. A care home must be able to hand out a radio or phone in an emergency regardless of an unpaid invoice. Billing restricts only **growth and administration**: creating assets, staff, facilities, tablets, exports and premium features. This is stricter than the contract's minimum ("returns must not be blocked") and is enforced as a tested invariant.

Limit behaviour: creation functions check `effective_entitlements(org)`; over a limit they refuse with a plain-English message and an upgrade prompt. A downgrade below current usage never deletes anything: existing items keep working, new ones are blocked until usage fits.

## 5. Flows

1. **Checkout:** owner opens `/manage/billing`, chooses plan and interval; the server action validates and authorises, opens a reservation, creates a Stripe Checkout Session in test mode (trial days from the registry), and redirects. Return URLs are fixed paths on `APP_URL`. The success page only polls `billing_accounts`; it never trusts the redirect.
2. **Webhook:** verify signature on the raw body, reject wrong `livemode`, insert `event_id` (conflict means duplicate, return 200), fetch the live subscription, upsert `billing_accounts` if newer, append `billing_events`, all in one transaction.
3. **Portal:** owner-only; customer id from the mapping; return URL fixed.
4. **Payment failure:** `past_due` with a documented grace period, banner and email to owners; staff unaffected.
5. **Cancel/refund:** state change recorded; access to growth features follows the entitlement rules above; data is never deleted by billing events.

## 6. Test plan (maps to contract point 7)

Wrong tenant (cannot read or act on another org's billing); unauthenticated; manager without owner role; forged price/plan/interval/org id; repeat or concurrent checkout (one subscription only); replayed webhook; invalid signature; wrong `livemode`; out-of-order events and reconcile; trial start and end; payment failure and recovery; cancel and refund; expired or suspended organisation **can still collect, return, transfer and report faults**; plan-limit enforcement and downgrade-over-limit; registry/database drift test; Stripe test clocks for time-based transitions. All with isolated Supabase staging and Stripe **test** resources and Stripe test cards only.

## 7. Open decisions for the owner

1. **GST:** are displayed prices inclusive or exclusive of GST, and are invoices tax invoices (Stripe Tax)?
2. **Plan limits:** the proposed Starter cap of 15 assets is below the programme's 20-item pilot dataset and below a typical care home; confirm caps for assets, staff, facilities and tablets (the registry makes this a one-file change).
3. **Trial terms:** length, card required up front or not, what happens at trial end.
4. **Annual discount and proration** rules; plan names and currency (AUD proposed).
5. **Confirm the safety rule** that staff operations are never blocked by billing.
6. Stripe account verification, support address, and legal terms (O-8, O-13).

## 8. Sequencing and coordination

- M2.1 (roles, including `billing:manage`) and M2.3 (sign-up hint, MFA for billing actions) come first; staging (M1.6) is required for webhooks and Stripe test mode; then M6.2 plans and entitlements, then M6.3 Stripe, then M6.4 platform dashboard.
- Merge order: marketing branch first (after fixing MK-1 to MK-3), then the shared registry replaces `components/marketing/plans.ts` when M6.2 lands. Until billing exists, pricing CTAs keep linking to plain `/signup` and the page keeps its "indicative, no payment" wording.
- Do not overwrite the marketing website; changes to its plan data go through the registry adapter agreed above.
