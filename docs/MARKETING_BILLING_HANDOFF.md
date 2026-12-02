# Marketing website and Stripe integration handoff

Branch: feat/marketing-website. This is a marketing increment, not a payment implementation or production release.

## Scope
- Replace only app/page.tsx; add app/pricing/page.tsx and components/marketing/*.
- Existing /login and /signup are actual application entry points; no new auth, database, global CSS, dependency, application route or production settings changes.
- Demo is local React state with fictional data; never touches Supabase.
- No published testimonials, customer numbers, guaranteed performance, fake trust badges or unverified contact addresses.
- Prices AUD 29/59/149 monthly and proposed 20% annual reduction are product hypotheses. Confirm GST, plan entitlements, supported features, trial terms and exact price IDs before taking payments.

## Proposed contract for Claude's billing backend (coordinate before implementing)
1. Authenticated manager signs up and completes existing organisation onboarding. Billing belongs to the organisation, not a staff PIN or device. Expose the subscription selection in the authenticated manager billing flow.
2. Server-only checkout action accepts plan key starter|professional|business and interval monthly|annual; authorise organisation owner using verified session and membership. Derive organisation ID on server. Resolve approved Stripe test-mode Price IDs from server-side configuration; never trust a displayed amount, arbitrary URL, price ID or organisation ID supplied by client.
3. Use the official pinned Stripe SDK after dependency review, Stripe-hosted subscription Checkout, test credentials only, and verified fixed application origin for return URLs. Reject live keys and live-mode events in staging. Do not collect card details locally.
4. Use durable organisation-to-customer mapping; prevent duplicate subscription creation with transaction-level reservation and Stripe idempotency. Checkout success redirects are not proof of payment. Verify Stripe webhook signatures over the raw body; deduplicate event IDs; handle out-of-order updates and reconcile current subscription state against Stripe. Persist entitlement changes atomically and enforce them server-side.
5. Billing portal requires an authorised organisation owner; derive Stripe customer from trusted mapping. Cancellation or failed payment must not block returning checked-out equipment. Do not expose customer or subscription identifiers to other tenants.
6. Before wiring pricing CTAs to checkout, coordinate a single shared plan registry and authenticated billing route with Claude; do not pass price choices into the existing signup flow until it supports validated intent. Current links deliberately go to /signup without preserving a paid-plan selection. Never present demo pricing as active.
7. Test with isolated Supabase and Stripe test-mode resources only. Cover wrong tenant, unauthenticated user, manager without owner role, forged price, repeat checkout, replayed/invalid webhook, expired subscription, out-of-order event, payment failure, refund/cancel and successful return while billing restricted. Use Stripe test cards only.
8. Owner must approve actual commercial terms, Stripe account verification, support address, privacy/terms and live deployment. Avoid production changes on this branch.

## Review commands
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run dev

Open / and /pricing on localhost. Test manager/staff demo transitions, reset, annual toggle, signup/login links, mobile layout, keyboard focus and contrast. Run full CI and browser smoke tests before merge. No test is claimed to have passed by this handoff.
