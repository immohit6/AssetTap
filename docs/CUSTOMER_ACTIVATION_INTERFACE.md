# Customer activation: the exact interface for the website

Status: **written and tested locally against the real migrations and route code, with a local stand-in for Stripe. Not applied to staging or production. Stripe test mode has NOT been exercised against Stripe itself** (no Stripe test account or keys have been supplied yet). Nothing here is approved for live payments.

Backend: `dev/commercial-programme` (draft PR #10). Reply to `docs/CUSTOMER_ACTIVATION_HANDOFF.md` on `codex/public-website` (commit `e6bd110`). The website branch was not touched.

Everything below is owned by the backend. The website only renders it and links to it.

## 1. The catalogue: `GET /api/plans`

Public, read-only, cacheable (`Cache-Control: public, s-maxage=60, stale-while-revalidate=300`). No secrets, no provider ids, no customer data.

```json
{
  "ok": true,
  "currency": "AUD",
  "tax": "exclusive",
  "mode": "enquiry",
  "catalogue_version": 1,
  "trial_days": 30,
  "grace_days": 7,
  "trial_requires_card": false,
  "signup_path": "/signup?plan={key}&interval={monthly|annual}",
  "plans": [
    { "key": "starter", "name": "Essential", "version": 1, "monthly_cents": 990, "annual_cents": 9900,
      "tax_treatment": "exclusive", "active_assets_per_facility": 10, "staff": "unlimited",
      "features": [ { "key": "qr_collect_return", "name": "QR collection and return", "release_status": "enabled" } ] },
    { "key": "professional", "name": "Standard", "monthly_cents": 1990, "annual_cents": 19900, "active_assets_per_facility": 30 },
    { "key": "business", "name": "Plus", "monthly_cents": 3990, "annual_cents": 39900, "active_assets_per_facility": 100 }
  ]
}
```

- Prices are per facility, integer AUD cents, excluding GST (the GST treatment is the owner's pending decision D-3; render "excl. GST").
- `features[].release_status` is `enabled`, `implemented` or `roadmap`. **Show a feature as available only when `enabled`.** `advanced_analytics` is `roadmap` today, so it must read "coming soon", not "included".
- Plan keys are stable: `starter`, `professional`, `business`. Display names come from `name`. `pilot` and `enterprise` are never returned (enterprise is enquiry-only).
- **`mode`** tells the website what the buttons may do:
  - `enquiry` (default, and whenever anything is missing or invalid): no purchase. Show enquiry and "start free trial" links only.
  - `test`: Stripe test mode works. **Staging only. Never present this as a real purchase.** Label it clearly.
  - `live`: only after the owner's explicit approval (a live Stripe key alone does not switch it on).
- On any failure the endpoint returns HTTP 503 `{ "ok": false, "mode": "enquiry", "error": { "code": "catalogue_unavailable", ... } }`. Treat that as enquiry-only.

The website must not hold prices of its own. The single-price owner settings in the website branch (129 / 1290) must be removed or read from this endpoint.

## 2. Sign-up link: `GET /signup?plan=<key>&interval=<monthly|annual>`

- `plan` must be one of `starter`, `professional`, `business`. `interval` is `monthly` or `annual` (default `monthly`).
- Anything else (unknown, `pilot`, `enterprise`, wrong case, extra characters) is silently ignored: the visitor simply gets the default Essential trial. There are no redirects and nothing from the link is echoed back.
- This is **a hint only**. It never charges, activates or grants anything.
- The page shows a plain summary (taken from the catalogue) and carries the hint with the new account through e-mail verification (stored with the account for 14 days, then it falls back to Essential monthly).

## 3. What sign-up and onboarding do (automatic)

1. Manager creates an account (`/signup`), verifies their e-mail, logs in, and completes onboarding (`/onboarding`: organisation name, first facility, time zone).
2. In one database transaction (idempotent; a second submit is refused with "You already belong to an organisation"): create the organisation, the facility, the owner membership, **and a 30-day card-free trial on the chosen plan**. Per-facility entitlement row is created with source `trial`.
3. A facility added later joins the organisation's plan automatically (never the unlimited pilot).
4. **There is no unlimited default for new customers.** The only unlimited state is `pilot`, set by a platform operator with a recorded reason. Existing organisations are converted to explicit approved pilots by migration `20261228` (review the list before applying).
5. One trial per organisation, ever. The trial cannot be restarted by the customer.

## 4. Checkout and portal (authenticated; billing owner only)

All three are same-origin routes using the manager's session cookie. POSTs must carry an `Origin` header equal to the site's own origin, otherwise `bad_origin`.

| Route | Method | Body | Success |
| --- | --- | --- | --- |
| `/api/billing/checkout` | POST | `{ "plan": "<key>", "interval": "monthly\|annual" }` (extra fields are rejected) | `200 { "ok": true, "url": "https://checkout.stripe.com/..." }` — redirect the browser to `url` |
| `/api/billing/portal` | POST | none | `200 { "ok": true, "url": "https://billing.stripe.com/..." }` |
| `/api/billing/status` | GET | none | `200 { "ok": true, "mode": "...", "status": { ... } }` |

The server resolves the Stripe price from its own configuration, the organisation from the session, the quantity from the facility count, and the customer from its own records. **The browser never supplies a price, organisation id or Stripe id.** Prices are mapped by the server settings `STRIPE_PRICE_<PLAN>_<INTERVAL>` (six values); card details never reach AssetTap (Stripe-hosted Checkout only).

Return pages: `success_url` is `/manage/billing?checkout=return`, `cancel_url` is `/manage/billing?checkout=cancelled`. **Returning from Checkout never activates anything.** The page shows "processing" until Stripe's signed webhook has been applied.

### Error responses (all routes)

`{ "ok": false, "error": { "code": "<code>", "message": "<safe text to show>" } }`

| code | HTTP | Meaning |
| --- | --- | --- |
| `unauthenticated` | 401 | Not signed in |
| `forbidden` | 403 | Signed in but not the billing owner of an organisation |
| `bad_origin` | 403 | POST not from this site |
| `bad_request` | 400 | Body missing, malformed or has extra fields |
| `invalid_plan` | 400 | Plan or interval not allowed (including `pilot`, `enterprise`) |
| `checkout_unavailable` | 503 | `mode` is `enquiry`; online purchase is off |
| `already_subscribed` | 409 | A paid subscription exists; use the portal |
| `no_payment_account` | 409 | Portal requested before any subscription |
| `provider_error` | 502 | Stripe unreachable or refused; nothing was charged |
| `server_error` | 500 | Unexpected |

### Activation status object (`status`)

```json
{ "state": "trial", "plan_key": "starter", "plan_name": "Essential", "interval": "monthly", "status": "trialing",
  "trial_ends_at": "2027-01-05T00:00:00Z", "current_period_end": null, "past_due_since": null, "grace_ends_at": null,
  "restricted_reason": null, "has_payment_account": false,
  "pending_checkout": null,
  "facilities": [ { "id": "...", "name": "Wattle House", "plan_key": "starter", "plan_name": "Essential", "asset_limit": 10, "active_assets": 3 } ] }
```

`state` is one of: `not_set_up`, `pilot`, `trial`, `trial_ended`, `processing` (a checkout was started in the last 2 hours and the provider has not confirmed yet), `active`, `past_due_grace` (7 days), `past_due_restricted`, `cancelled`, `suspended`. `suspended` is a separate switch: a payment never lifts it.

## 5. Limits and locked features

- Active-asset limits are **per facility**: 10 / 30 / 100. Staff are unlimited. The limit is checked in the database under a per-organisation lock, so simultaneous requests, CSV import, bulk create, reactivation of a retired item and moving an item into a facility cannot exceed it.
- Over-limit error (database `P0001`, hint `upgrade_required`, detail JSON):
  `{ "code": "RESOURCE_LIMIT_REACHED", "resource": "assets", "current": 10, "allowed": 10, "plan": "starter", "upgrade_to": ["professional", "business"] }`
- Locked premium features return a plain message (`Bulk asset registration is not included in your Essential plan...`, hint `upgrade_required`, detail `{ "code": "feature_locked", "feature": "...", "plan": "..." }`).
- Billing restriction (ended trial, unpaid after grace, cancelled, suspended) blocks **growth and premium features only**. Staff collect, return, hand-over and fault reporting always work.

## 6. Provider events (server to server, not for the website)

`POST /api/stripe/webhook` — raw-body signature check (5-minute tolerance), duplicate and out-of-order protection, live events refused. Subscription created / updated / deleted events apply the plan to every facility of the organisation (facilities an operator set by hand are left alone). Recovery from a failed payment is automatic when Stripe reports the subscription active again.

## 7. Staging acceptance: what has and has not been run

Run locally (real migrations, real route code, local Stripe stand-in): all three plans and both intervals through plan hint, account, onboarding, trial, checkout, processing, signed event, verified activation, exact limit then rejection; replay and out-of-order events; wrong signature; unknown organisation; non-owner; signed-out; tampered/internal/expired hints; abandoned checkout; payment failure, grace and recovery; suspension surviving a payment; operator-approved pilot, trial extension and complimentary plan.

**Not run:** anything against Stripe itself (test clocks, test cards, asynchronous payment), real e-mail verification and the carrying of the plan hint through Supabase Auth, browser journey on staging, mobile screenshots, the website CTAs (not yet connected). These need a Stripe test account and a staging deployment.
