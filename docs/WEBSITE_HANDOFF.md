# Handoff for whoever builds the public website

The product app lives in this repository. The website (pricing, marketing pages) is built separately. These are the rules the app already enforces, so the site must match.

## Plans (the registry is shared; prices are placeholders until the owner decides)
| Key | Name | Notes |
| --- | --- | --- |
| `starter` | Starter | limits and price: placeholder |
| `professional` | Professional | placeholder |
| `business` | Business | placeholder |
Billing periods: `monthly`, `annual`. Prices are whole cents (AUD). Do not hard-code limits or prices in two places: read them from one shared list. There is also a free `pilot` plan that is not for sale on the site.

## Rules the site must follow
1. **Buying is not live.** Until a Stripe test account exists and the owner approves, every "buy" button is "Contact us / ask about the pilot". Do not collect card details anywhere.
2. **Plan hint only.** A "Choose plan" button may send the visitor to `/signup?plan=<key>&interval=<monthly|annual>`. **The sign-up page does not read these values yet (it ignores them), so today this simply opens sign-up.** When the app starts reading them they will be a hint only: they can never grant a plan or discount, and unknown values are ignored.
3. **No login before prices.** Plans and prices are public. An account is created at sign-up; billing belongs to the organisation and only the owner can manage it.
4. **Staff never create accounts.** They scan a QR label and use Employee ID and PIN. Copy on the site must not say staff "sign up".
5. **No resident information.** The product stores none; the site must not suggest otherwise or show screenshots containing real names.
6. **Staff are never blocked by billing.** Collecting and returning continues even if payment fails or a subscription ends. Only adding new things pauses. It is fine to promise this.
7. **Draft legal pages.** `/privacy` and `/terms` are drafts (see `docs/LEGAL_DRAFTS.md`); do not remove the draft notice until a lawyer has reviewed them.
8. **Contact details.** The email shown on the current site is a placeholder; use the real one when the owner provides it.

## What exists in the app
Home `/`, `/signup`, `/login`, `/privacy`, `/terms`. The app routes `/manage`, `/platform` (operator only), `/a/...`, `/kiosk` are not for the website and are excluded from search engines.

## Claims you can make today (all tested)
Scan a QR label, enter your Employee ID and PIN, collect, return; live board; overdue and fault flags; history you can filter and export; printable labels; optional shared ward tablet; second-step sign-in for owners and administrators; each organisation's data is separated at the database level; the history cannot be edited or deleted. Do not claim: email alerts (not connected), online payment, uptime promises, certifications, or customer names.
