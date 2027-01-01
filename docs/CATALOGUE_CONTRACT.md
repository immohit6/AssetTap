# Public plan catalogue contract

One chain, one source of truth:

**Owner portal (`/platform/pricing`, plan builder) → Supabase `plans` + `plan_versions` → `get_plan_catalogue()` → `GET /api/plans` → website, sign-up, checkout and plan-change pages → Stripe price → subscription → enforced limits and features.**

The database owns every value. The website only presents what the API returns. Code: `supabase/migrations/20270111000200_catalogue_contract.sql`, `app/api/plans/route.ts`, `lib/billing/public-catalogue.ts` (validator, safe for browser code). Tests: `tests/db/catalogue-contract.test.ts`, `tests/unit/catalogue-contract.test.ts`, `tests/db/commercial-consistency.test.ts`.

## What is listed

A plan appears only if it is **public**, **not archived** and has a **published** version. Draft, scheduled and retired versions, private plans (`pilot`, `enterprise`, custom plans) and archived plans never appear. The owner portal's "preview as customers see it" uses the same function (`_plan_catalogue_entry`) as the public catalogue, so they cannot differ.

The supported self-service plans are `starter`, `professional` and `business`. The API lists **one to three** of them (a plan that is not ready is absent; the page still works). No other plan type is introduced.

## Response (`GET /api/plans`)

| Field | Meaning |
| --- | --- |
| `ok`, `currency` (`AUD`), `tax` (`exclusive` or `inclusive`) | Prices are integer AUD cents; every plan has the same tax treatment |
| `mode` | `enquiry` (no online purchase), `test` (Stripe test mode, staging only, label it), `live` (only once the owner approves) |
| `catalogue_version` | Highest published plan version in the list |
| `trial_days` (always 0), `trial_requires_card` (false), `grace_days` | Fixed commercial rules (no free trials) |
| `plans[]` | In display order. Do not re-sort by name |

Each plan:

| Field | Meaning |
| --- | --- |
| `key`, `name` | Identifier and customer-facing name |
| `status` | Always `published` |
| `display_order` | Position (smaller first) |
| `version`, `effective_from` | The published version and when it took effect |
| `monthly_cents`, `annual_cents` | Recurring price, ex or inc GST per `tax` |
| `setup_fee_cents` | One-time fee of the published version, 0 for none. Show it wherever the price is shown |
| `active_assets_per_facility` | Whole number, or **null = unlimited**. `assets_unlimited` says the same as a boolean. The two must agree |
| `staff` | Always `unlimited` |
| `features[]` | `key`, `name`, `release_status` (`enabled` / `implemented` / `roadmap`), `category`. Show not-yet-built features as "not yet available" |
| `billing_available` | `true` only when online checkout can start for this plan now: a Stripe key and webhook secret are set and the published version has monthly and annual Stripe prices (and a setup-fee price when it has a fee). When `false`, show "Enquire" instead of Buy |

## Freshness and caching

- The API first applies any scheduled price change whose time has come (`plan_versions_activate_due`), so a price never waits for the daily job.
- `Cache-Control: public, max-age=0, s-maxage=10, stale-while-revalidate=0`. A newly published price is visible to every visitor within **about 10 seconds**, never longer. Browsers always revalidate; the website fetches with `no-store`.
- Checkout always resolves the Stripe price on the server from the database at the moment of purchase, never from what the browser displayed. Display and charge can differ only inside that ten-second window while a price change is being published.

## Existing customers

A published change never alters what an existing customer pays: each subscription is stamped with the version it signed up on (`org_billing.plan_version`) and moves only through the existing authorised migration process (`platform_version_migrate_prepare` and its confirm step, plan changes). Covered by `pricing-versions.test.ts`, `version-migration.test.ts`.

## What the design side must do (see `docs/TEAM_HANDOFF.md`)

1. Import the validator from `lib/billing/public-catalogue.ts` (or mirror it exactly) instead of the older copy in `app/(marketing)/pricing/publicCatalogue.ts`: that copy rejects an unlimited plan, requires exactly three plans, re-sorts plans by a fixed name order and drops `setup_fee_cents`.
2. Show unlimited as "Unlimited" (use `capacityLabel`), never "Up to null" or a blank. `components/ActivationCard.tsx` prints the raw value today.
3. Show the setup fee next to the price when it is above zero.
4. Use `billing_available` to choose between Buy and Enquire.
