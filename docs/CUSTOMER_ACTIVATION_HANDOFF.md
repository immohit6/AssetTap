# Customer activation handoff — staging milestone

Status: proposed integration contract; not implemented or approved for live payments.
Website: `codex/public-website` (draft PR #11). Backend: `dev/commercial-programme` (draft PR #10). Keep both drafts unmerged until coordinated review. No new website or production changes.

## Observed baseline (6 December 2026)
- Website pricing cards have monthly/annual selector and email enquiry links only. The display-only plan array is in app/(marketing)/pricing/PlanComparison.tsx.
- Backend signup creates manager auth; onboarding creates organisation and facility then redirects to /manage. It does not carry plan intent into onboarding.
- Backend /manage/billing displays status and resource usage but explicitly states online payments and plan changes are not switched on.
- The Stripe webhook route exists but is conditional on configuration and is not evidence that Checkout, renewals or activation work.
- Billing foundations currently seed placeholder organisation-level caps of 50/250/1000 assets, a 14-day grace period and an unlimited pilot default when no billing row exists. These must be reconciled before commercial signup. Existing legitimate pilots need an explicit grandfathering decision, not silent loss of access.

## Proposed commercial catalogue (pending owner confirmation)
| Key | Display name | Monthly cents AUD | Annual cents AUD | Active assets per facility |
| --- | --- | ---: | ---: | ---: |
| starter | Essential | 990 | 9900 | 10 |
| professional | Standard | 1990 | 19900 | 30 |
| business | Plus | 3990 | 39900 | 100 |

Proposed 30-day card-free trial, unlimited staff on paid plans, seven-day payment recovery grace period, prices excluding GST subject to confirmation. Enterprise arrangements are enquiry-only. Trial entitlement limits, repeat-trial policy, kiosk allowance, GST and safety continuity policy require owner confirmation. Planned features are not available for sale until implemented and validated.

## Customer journey
1. Public pricing displays a safe read-only projection of the canonical catalogue. Customer chooses a plan and interval.
2. After the backend declares signup integration ready, website CTA links to /signup?plan=starter&interval=monthly (or corresponding allowlisted values). This is an intent hint, not permission, a charge or activation.
3. Backend validates and persists intent across email confirmation, login and onboarding using a server-validated mechanism with expiry. No open redirects; no price, tenant ID or provider ID from the client is authoritative.
4. Verified account creates its own organisation/facility with owner membership. Atomically create a restricted pending or explicitly time-limited trial entitlement; do not default new commercial accounts to unlimited pilot. Duplicate onboarding is safe.
5. Authorised billing owner selects trial or paid checkout; present verified terms, amounts, GST, renewal and cancellation before consent. Trial starts only once under the approved eligibility policy. Checkout uses server-resolved Stripe price IDs and idempotency.
6. Return from Checkout shows processing until verified provider state is durably applied; never grant access based on redirect. Webhook and reconciliation maintain paid-through dates, facility allocation and restrictions.
7. Dashboard shows plan, usage, expiry/renewal, billing state and accessible recovery/upgrade path. Enforce limits atomically across create/import/reactivate/transfer. Preserve records and essential custody operations during billing restrictions in line with approved safety policy. Security suspension is independent.

## Interface to agree before wiring buttons
Backend owns the canonical public catalogue and exposes a typed, read-only server helper or documented endpoint returning version, currency, tax treatment, plan key/name, monthly/annual cents, per-facility limit, shipped/planned feature lists, trial terms, and a trusted readiness mode (enquiry/test/live). No secrets, tenant details or Stripe private IDs.
Backend owns signup intent validation, onboarding, authenticated checkout/portal initiation and activation status. Provide exact route/action names, types, error codes, authentication requirements, and example responses. Proposed structured limit error: code RESOURCE_LIMIT_REACHED, resource, current, allowed, applicable plan and eligible upgrade keys. Verify server-side, do not trust browser values.
Website owns rendering catalogue, billing interval selection, accessible CTAs, plan selection hint and public activation messaging. Replace local preview data with canonical projection only after contract is delivered. Remove/reconcile obsolete single-price owner settings. Default to enquiry-only when configuration/catalogue is missing or invalid. Test mode must never appear as a live purchase.
A shared registry drift test must compare UI display, DB limits and provider price mapping.

## Staging acceptance tests (mandatory)
- All three plans and both intervals: website → signup → email verification → onboarding → trial or Stripe test checkout → verified dashboard with correct plan, price and per-facility allowance.
- Existing manager login and staff QR/kiosk operations regressions; wrong organisation/facility denied.
- Missing/invalid/tampered plan/interval, expired intent, duplicate onboarding, duplicate checkout, cancelled checkout, unpaid and asynchronous payment, repeated/out-of-order webhook, signature and mode validation.
- No new commercial organisation falls back to unlimited pilot. Trial expiry and repeat-trial policy enforced; existing authorised pilots handled explicitly.
- Register exactly 10/30/100 active assets and reject next; simultaneous, bulk, archived reactivation and transfer attempts cannot bypass limits. Staff not charged per account.
- Upgrade only after verified entitlement, downgrade preserves records, renewal failure/recovery and security suspension independent.
- Mobile/desktop keyboard accessibility, billing selector, confirmation screen, no false activation or premature payment claim.
- Record CI, staging DB, Stripe test clocks/cards and browser evidence for each scenario; no production credentials or customer data.

## Release sequence
Backend first supplies contract, signup provisioning and verified Stripe test flow. Website then replaces enquiry CTAs and preview catalogue in the existing branch. Resolve overlapping routes and competing owner interfaces in an explicitly reviewed integration step; do not blindly merge drafts. Run complete staging journey, confirm terms and commercial policies with owner, approve launch separately. Until then the website remains an enquiry-only preview and live activation is not claimed.
