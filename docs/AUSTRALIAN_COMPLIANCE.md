# Australian online-selling compliance checklist (10 Dec 2026)

**Not legal or tax advice.** This is an engineering review of what AssetTap does today against the rules that normally apply to an Australian business selling software online to other businesses. The rules below are summarised from general knowledge (my knowledge ends mid-2026), so **every row marked Lawyer or Accountant must be confirmed with them and against the regulator's current guidance** before launch. Evidence for "in place" rows comes from the code and tests in this repository.

Status key: **Done** (verified in the repository) · **Gap-backend** (Claude) · **Gap-design** (Codex) · **Owner** · **Lawyer** · **Accountant**.

## 1. Australian Consumer Law (ACL), enforced by the ACCC

| # | Rule in plain English | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 1.1 | **Consumer guarantees** (acceptable quality, fit for purpose, due care and skill) can apply to business customers. The A$100,000 test concerns the amount paid or payable for the supply and is one of the statutory criteria | Terms draft preserves statutory rights (`docs/legal/TERMS_OF_SERVICE.md` section 9) | Lawyer to confirm |
| 1.2 | **Unfair contract terms** rules cover standard-form contracts with small businesses (under 100 employees or under A$10m turnover); unfair terms are void and now carry penalties | Draft is deliberately two-sided (both can terminate, change notice with a right to cancel, a liability cap that applies to both). Aged-care providers are often small businesses | Lawyer |
| 1.3 | **Price must be clear and the full price shown up front**, including GST and mandatory fees (the single-price and "drip pricing" rules) | The public pricing page shows "excluding GST" and the one-off setup fee appears in the catalogue contract. **Showing only ex-GST prices to buyers who count as consumers is a risk.** Recommend showing the GST-inclusive total as well, or "plus GST" with the GST-inclusive figure next to it | Owner + Accountant decision (M-03), then Gap-design |
| 1.4 | **No misleading claims** on the website or in marketing (s18) | Pricing page marks unbuilt items "not yet available" (for example advanced analytics). Marketing review exists (`docs/MARKETING_REVIEW.md`). Every claim must be true on the day it is published, including uptime figures, "Australian data" and security statements | Owner reviews before publishing |
| 1.5 | **Auto-renewal and cancellation must be clear** and easy | Checkout shows plan, price and period; renewal and cancellation wording is in the Terms draft (clauses 6.4, 7). Cancellation and portal pages exist. The renewal reminder (6.4) is not built | Terms: Lawyer. Reminder email: Gap-backend (small, after the email provider is chosen) |
| 1.6 | **Refunds** must follow the guarantees; you cannot say "no refunds" | Refund policy (register M-04) not yet written; the Terms draft sets the minimum | Owner |
| 1.7 | **Testimonials and reviews** must be genuine | None published | Owner |

## 2. Tax: GST, ABN and tax invoices (ATO)

| # | Rule | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 2.1 | Register for **GST** when annual turnover reaches A$75,000 (earlier if you choose) | Not decided (register M-03). Prices are stored as ex or inc GST in one setting and all pages follow it | Accountant, Owner |
| 2.2 | A **tax invoice** is needed for sales over A$82.50 (incl. GST) when the buyer asks: it must show "Tax invoice", your ABN, date, description, GST amount | Stripe issues the invoice. **Your ABN and "Tax invoice" settings must be set in the Stripe dashboard**; not yet done. Checkout does not yet collect the customer's ABN | Owner (Stripe settings). Customer ABN collection: Gap-backend, see section 9 |
| 2.3 | Show your **ABN** on the website and invoices | Not shown; there is no ABN in site settings | Owner supplies; Gap-design to display in the footer |
| 2.4 | Keep tax records for **5 years** | Billing events and the ledger are append-only and kept; the retention periods in the Privacy Policy draft say 7 years pending the accountant | Accountant |
| 2.5 | Stripe Tax / automatic GST calculation | Not enabled in code (`automatic_tax` is not set). Not needed if prices are fixed and GST is simply added; needed if you want Stripe to compute it | Owner + Accountant |

## 3. Privacy Act 1988 and the Australian Privacy Principles (OAIC)

| # | Rule | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 3.1 | A clear **privacy policy** covering what is collected, why, who sees it, overseas disclosure, access, complaints | Full draft written: `docs/legal/PRIVACY_POLICY.md`; the site pages render the full review drafts | Owner reviews, Lawyer signs off, Codex renders it |
| 3.2 | **Data minimisation and security** | No resident data by design; PINs, setup codes and badges stored hashed; passkeys store only the public key; row-level security on every table; append-only ledgers | Done |
| 3.3 | **Notifiable Data Breaches scheme**: assess within 30 days, notify if serious harm is likely | Procedure in `docs/INCIDENT_RESPONSE_RUNBOOK.md` | Done (written, never rehearsed: S-06) |
| 3.4 | **Access, correction and deletion** | Staff anonymise, organisation export and controlled delete, note redaction exist (`docs/DATA_RETENTION_REVIEW.md`) | Done |
| 3.5 | **Overseas disclosure**: say where data goes | Database is in Sydney; Stripe, the email provider and Vercel's network may be offshore; the policy lists them with `[confirm]` | Owner confirms provider locations |
| 3.6 | **Whether the Act applies**: small businesses under A$3m turnover are often exempt, but not if they trade in personal information or hold certain data | Policy says AssetTap follows the APPs either way | Lawyer |
| 3.7 | Recent reforms: a statutory tort for serious privacy invasions and new transparency for automated decisions (some commence in 2026) | AssetTap makes no automated decisions affecting people; the policy says so | Lawyer to confirm commencement dates |
| 3.8 | **Cookies and trackers** | I found no analytics, advertising or tracking code in the app; only sign-in and preference cookies | Done (re-check before adding any analytics) |

## 4. Spam Act 2003 and email (ACMA)

| # | Rule | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 4.1 | Commercial email needs **consent, sender identification and an unsubscribe** | AssetTap sends only service messages (sign-in, alerts a manager asked for, billing). No marketing email exists in the code | Done |
| 4.2 | Before any newsletter or promotion | Needs a consent record and unsubscribe link; do not build one without deciding to market by email | Owner decision |
| 4.3 | Real sending domain with SPF, DKIM, DMARC | Not set up (M-05, M-06). Steps in `docs/EMAIL_SETUP.md` | Owner |

## 5. Payments and cards

| # | Rule | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 5.1 | **Card data (PCI DSS)**: never handle card numbers yourself | Payment is on Stripe's hosted page; no card fields or storage anywhere in the repository (`docs/BILLING_LIFECYCLE.md`) | Done |
| 5.2 | Strong customer checks and receipts | Stripe handles them. **Enable "email customers receipts" and the invoice ABN in the Stripe dashboard** | Owner |
| 5.3 | **Card surcharging** limits (the RBA is phasing surcharges out) | None applied | Done |

## 6. Contracts and records

| # | Rule | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 6.1 | **Proof the customer accepted the Terms** (version and time) so they can be enforced | **Gap.** The signup page has no acceptance box and nothing records acceptance. The Stripe checkout also does not require consent to the Terms (`consent_collection` is not set; Stripe needs your Terms URL saved in the dashboard first) | Gap-design (checkbox) and Gap-backend (record); see section 9 |
| 6.2 | Terms and Privacy Policy **easy to find** | `/terms` and `/privacy` exist and are linked; the review drafts remain marked as drafts pending final approval | Gap-design: remove the notice after approval |
| 6.3 | Business identity | Legal name, ABN, contact, trading-name registration (ASIC if you trade under a different name) | Owner |

## 7. Accessibility and consumer-facing quality

| # | Rule | Where AssetTap stands | Status |
| --- | --- | --- | --- |
| 7.1 | Websites should be accessible (Disability Discrimination Act; WCAG 2.x AA is the accepted measure) | Automated accessibility scans pass on all 36 manager screens and the platform console (`docs/ROUTE_AUDIT.md`). One known contrast defect on the Handover page is with Codex. **Automated scans are not a full audit** | Done, with Gap-design item and a human audit later |

## 8. Aged-care context

AssetTap stores no resident information and is not a clinical record, so most aged-care records and quality-standard rules sit with your customer, not with you. Customers will still ask: where is the data, who can see it, how do staff get access removed, what if there is a breach. Those answers are in the Privacy Policy draft, the data retention review and the pentest pack. **Do not claim compliance with any aged-care or government security framework unless you have been assessed against it.**

## 9. What I (Claude) can still build, once you say so

1. **Terms acceptance record.** A small database table and function that stores, for each organisation, the Terms and Privacy versions it accepted, who accepted and when (append-only). Codex adds a required checkbox at signup. About half a day with tests. **Contract is below for Codex.**
2. **Collect the customer's ABN and billing address at checkout** (Stripe `tax_id_collection` and billing address collection) so tax invoices carry it. Small change in `lib/billing/stripe.ts` plus a test.
3. **Require Stripe's Terms consent** at checkout (`consent_collection[terms_of_service]=required`). **Do this only after you have saved the Terms URL in the Stripe dashboard (Settings, Public details), otherwise checkout will fail.**
4. **Renewal reminder email** about 14 days before an annual renewal (needs the email provider first).

I have not built these yet because items 2 and 3 depend on dashboard settings only you can change, and item 1 should be agreed with the lawyer so the stored versions match the final published documents.

### Contract for Codex (also copied to `docs/TEAM_HANDOFF.md`)

- Signup and checkout need a **required** checkbox: "I agree to the Terms of Service and Privacy Policy", each linked, opening in a new tab. Do not pre-tick it.
- Show the price **including GST** next to or under the ex-GST price once the owner decides (register M-03), plus the setup fee and the billing period, before the pay button.
- Show the business name, ABN and a contact address in the site footer once supplied.
- Remove the "draft" notice from `/terms` and `/privacy` only when the owner says they are approved, then render `docs/legal/*.md`.
