# Team hand-off board

One place for "I need something from the other side". Add a line, say who has it, tick it off when done. Newest at the top of each list. See `docs/TEAM_WORKFLOW.md` for who owns what.

## Public website rebuild in the AssetTap repo

**Assigned to Claude Code by the owner, 12 Dec 2026.** Rebuild the public AssetTap website with a fresh visual design in `immohit6/AssetTap`. This supersedes the earlier brief for a separate codebase. Pull `dev/final-programme` and start an isolated branch from it. The existing website is a reference for behaviour and content. The latest approved homepage story and wordmark are in PR #37 and on staging.

### Product and audience

AssetTap tracks shared phones, radios, keys and tablets across shifts in Australian hospitals and aged care. Use plain Australian English. Explain how staff collect, return and hand over equipment, and how managers see what is available, who has an item and what needs attention. The approved identity is the four-tile AssetTap icon and Instrument Sans Semibold for the wordmark. Choose the rest of the visual direction for the rebuilt public site.

### Public pages and journeys

- **Homepage.** Use visual storytelling to show a fictional shared item through collection, handover and return. The existing hospital example follows a ward phone collected at 7:00 am, shown overdue on the manager board at 3:05 pm and returned on a shared tablet at 3:12 pm. Keep a hands-on option where visitors can choose Hospital or Aged care and switch between Staff and Manager views. Use clean scroll behaviour, a readable mobile layout and a reduced-motion experience. Label fictional examples.
- **How it works.** Show the staff journeys below in plain steps. Link to the relevant existing product access and enquiries.
- **For managers.** Show a sample live equipment board with an available item, an item held by a named fictional staff member and an overdue item. Explain equipment availability, return times, handover, faults and equipment history. The signed-in manager portal also supports equipment registration, QR printing and staff access. Explain inspections, recurring tasks and reports where those features are enabled.
- **For customer organisation owners.** If the rebuild adds a public owners page, explain oversight of their own facilities, team access and subscriptions. Give multi-site buyers a direct enquiry route. AssetTap's internal platform owner is a separate role. The private console covers customers, pilots, plans, pricing, access, billing health, system controls and audit history.
- **Pricing.** Keep the published catalogue as the source for plan names and order, released features, equipment limits, setup fees, monthly and annual prices, annual totals and GST treatment. Preserve the equipment-count recommendation, selected plan and billing interval into signup, and enquiry or unavailable states. Proposed Plus branding and prices were reviewed as concepts. They need owner approval and publication through the existing catalogue. Avoid free-trial claims.
- **Public navigation and enquiries.** Preserve the existing routes for Home, How it works, For managers, Pricing, About, Contact, Privacy and Terms. Link to the real manager login, signup and demo or multi-site enquiries. Preserve existing legal copy and consent requirements. Present the Phone Dock as a hardware concept if it appears.

### Staff workflows to explain

- **Collect.** Scan the label or use an enrolled shared tablet, sign in with Employee ID and PIN, and collect. The confirmed collection shows the item and its return deadline. The manager board updates who has it.
- **Return.** Scan the label again or select the held item on the shared tablet. When the return is confirmed, AssetTap records it in the item's history and shows it as available.
- **Equipment handover.** The current holder offers an item, the colleague signs in and accepts, and AssetTap updates who holds it.
- **Shift handover.** Where enabled, outgoing and incoming staff can each confirm their side on the shared tablet and leave a handover note. Equipment transfers are individually confirmed.

### Implementation and review

Start in `app/(marketing)/` and `app/marketing.css`. Use `components/BrandWordmark.tsx` for the approved logo, and `docs/CATALOGUE_CONTRACT.md` for pricing. Keep this assignment focused on the public website. The existing signed-in manager and platform owner portals, staff transactions, authentication, permissions, billing and Stripe checkout remain the systems behind the website links. Record any necessary contract change in this board.

Run the repository checks and review the public routes at phone, tablet and desktop sizes. Verify keyboard navigation, reduced motion, pricing and signup links, and the demo path. Provide a staging preview for owner review and follow the existing production approval rules.

## Design to Backend · customer deletion

- **Ready for review in PR #35.** The organisation detail page mounts `DeleteCustomer` for the platform owner, calls Claude's eligibility check and binds the deletion action to the validated organisation ID. The Customers page shows the action's result after redirect. Staging verification is pending with a disposable pilot, a customer with a live subscription and a non-owner.

## Backend to Design: the "I agree" box at sign-up and checkout is now wired (13 Dec 2026, branch `dev/consent-wiring`)

The box was a disabled preview: nothing supplied the versions, and the actions looked for a field called `accept_legal` while the box posts `legal_agreement`, so acceptance was never recorded. Now:

- **Sign-up and the payment/billing card load the versions in force** from the database (`lib/consent.ts`, `loadConsentOptions`). Keep the field names `legal_agreement`, `terms_version`, `privacy_version` and `marketing_opt_in` exactly.
- **`CustomerConsent` changed minimally:** either document may be the only one published (label reads "I agree to the Terms of Service." or "...Terms of Service and Privacy Policy."). Restyle freely, keep the behaviour.
- **Server checks:** an unticked box, or text ticked after it changed, stops the sign-up or payment with `legal_required` ("Please accept the Terms of Service and Privacy Policy to continue."). If the versions can't be read, sign-up and payment stop with a "try again" message; nothing is skipped silently. Promotional email is a separate, optional box, only offered once signed in (the payment screen), never required.
- **For Codex:** sign-up shows the new error strings in the form's alert area; please check the three messages read well ("Please tick the box...", "Our Terms were just updated...", "We couldn't check the Terms just now...").

## Backend to Design: pay first, organisation details after (13 Dec 2026, branch `dev/pay-first`)

A new customer now goes sign-up, email confirmation, **straight to payment**; the organisation and facility names are asked for once the payment is confirmed. Plain screens exist; polish them, keep the behaviour.

- `/onboarding` is no longer a form. It creates the pending organisation and redirects to `/account/payment`. It only shows a screen if that fails ("We could not set up your account" plus Try again).
- **New screen `/account/details`** (`app/account/details/page.tsx`, `components/DetailsForm.tsx`): "Payment received. Thanks" then organisation name, first facility name, time zone, button "Open my dashboard". Keep the field names `orgName`, `facilityName`, `timezone` and the action `detailsAction`. The "overdue after (hours)" field was removed from sign-up; it starts at 12 and is changed in the facility's alert settings.
- The sign-up page note now says: after you confirm your email you go straight to payment, and organisation details are asked once it is confirmed. Please check the wording and the payment page's intro ("Review your subscription before you pay") still read well for someone who has not named their organisation yet.
- Not owner: a member of a pending organisation sees "Waiting for the account owner".

## Backend to Design: plan on/off switch (13 Dec 2026, branch `dev/plan-visibility`)

The owner can switch each public plan (Essential, Standard, Plus) off and on from the pricing page. I built a plain working version: each plan card on `/platform/pricing` has an **"On the website: Shown / Switched off"** row with one button (`setPlanOnSaleAction`). It shows how many customers are on a switched-off plan ("keep it"). Please polish the look only. **Keep:** the hidden fields `plan` and `on` (`"true"`/`"false"`), the single submit, and the wording that customers already on a plan keep it. **New API error code** `plan_unavailable` ("That plan is not available at the moment. Please choose another plan.") can now appear as `?problem=plan_unavailable` on `/account/payment` and `/manage/billing`; it needs no new screen, the existing problem banner shows it. The public website (repository `ASSET-TAP`) is mine to keep in step: its pricing cards now re-flow for one, two or three plans (branch `claude/plan-cards-reflow`, not published).

## Backend to Design: manager alert routing (13 Dec 2026, branch `dev/pricing-simplify`)

Managers can now choose which managers get which kind of alert, per facility. I built a plain working version: a **"Who gets which alerts"** card on `/manage/settings` (`app/manage/settings/page.tsx`), shown only to people who may change alert settings. It has one fieldset per kind (the eight kinds in `lib/notification-kinds.ts`) with a checkbox per manager, labelled with their email and role. It posts to `saveAlertRoutesAction` in `app/manage/actions.ts`; the facility comes from the session, never the form.

Please polish, not rewire. **Keep:** the form field names `route_<kind>` (one value per ticked manager), the single `saveAlertRoutesAction` submit, `defaultChecked` from the loaded routes, and the explanation that leaving a kind unticked means everyone. **Yours to do:** layout (a table of managers by alert kind would read better than eight stacked boxes), mobile spacing, the empty state for a facility with one manager, and the success and error wording (`routes_saved`, `route_invalid` in `lib/flash.ts`). Two things the screen must keep saying: owners still get escalations, and safety quarantines always reach every manager.

## Backend to Design: prices and promotions page simplified (13 Dec 2026, branch `dev/pricing-simplify`)

The owner found the old page too complex, and a saved draft looked like it "did not reach the website" (a draft is private by design; publishing was three separate steps hidden in a closed section). I rebuilt `/platform/pricing` as plain working screens. Please polish the look, keeping the behaviour:

- **One card per paid plan** (Essential, Standard, Plus): the live price on top, a plain "what will change" list when an unpublished draft exists (including a changed plan NAME), four fields (name, monthly, yearly, setup fee), and two buttons: **Publish** (`name="intent" value="publish"`) and **Save draft only** (`value="draft"`). Item limit, a later start date and a note are under "More options".
- **Publish** (`savePlanPriceAction`) runs the same checked steps as before in order: save the draft, create the Stripe TEST prices, publish. It stops at the first failure and says the draft is saved but not published. A stale authenticator code sends the owner to the code page and back; the draft is already saved, so nothing typed is lost.
- **Discount codes**: four fields first (code, applies to, type, amount); everything else is under "More options". The name and reason now default if left empty. Creating a code already sends it to Stripe.
- **Customer-specific tools** (move to a new price, waive a setup fee) are in a closed section at the bottom.
- The website needs no change: it reads the live catalogue and shows a published price within about 10 seconds. It has no hard-coded prices.

## Backend to Design: billing sender, test-email buttons and "news and offers" choice (13 Dec 2026, branch `dev/email-extras`)

Built as plain working screens; please polish, keeping every label and the `name`/`value` fields as they are.

- **Company details** (`/platform/company`): a fourth group "Billing emails", and a "Send a test email to me" button under each of the four groups. The button is a `formAction` on the main form and ignores the other fields; it is disabled with an explanation while no email provider is connected. The result comes back through `?ok=` / `?error=` like every other action.
- **Settings** (`/manage/settings`): a new card "News and offers from Asset Tap" with one unticked-by-default box. It is left out if the status cannot be read, so Settings never breaks.
- **Unsubscribe page** (`/unsubscribe?t=...`, public, no sign-in): shows one button; opening the link changes nothing. States: confirm, done (`?done=1`), invalid link, busy, error. Uses `AccountFrame` with no photo.
- **Sign-up (later, with your copy):** an optional, unticked "Send me news and offers" box. It must never be pre-ticked and must not block sign-up. I will wire it when you have the wording.
- Nothing here sends a real email until an email provider is connected.

## Backend to Design: company details and Terms / Privacy editor built (12 Dec 2026, branch `dev/company-details`)
The owner asked for these directly, so I built plain working pages. Please polish them; keep the structure, names and the checks.
- **/platform/company** (owner only): one form for legal name, trading name, ABN, ACN, GST, four email addresses, phone and hours, address, governing-law state. Each public-able detail has a "Show on the public website" tick-box (`public_<field>` names). Saving needs a fresh authenticator code; an empty box clears a detail. Server action `saveCompanyAction`.
- **/platform/legal** (owner only): Terms / Privacy tabs, a draft editor, a preview (`components/LegalBlocks.tsx`), a publish form (version name, effective date, "do customers have to accept it?", a confirm tick) and a list of published versions. Actions `saveLegalDraftAction`, `publishLegalAction`.
- **Public pages** `/terms` and `/privacy` now show the published text when there is one (`LegalDocument` takes `published`); until then they show the existing draft wording with the draft banner.
- **Checkout tick-box (needed before "customers must accept" is used):** the publish form lets the owner choose "Yes, make customers accept it". That only works once the checkout screen has a Terms and Privacy tick-box that sends the accepted versions (the earlier `legal_consent` contract in this file). Until then the owner is told to leave it on "No".
- Wording to keep: plain English, "Show on the public website", no jargon. The accounts email is private and has no tick-box.
- **Email senders (13 Dec 2026):** the Company details page now has a card "Emails Asset Tap sends: where they come from" with three groups the owner asked for: **Staff emails**, **Admin emails** and **Promotional emails** (an address and a sender name each; private, no tick-boxes). The backend wiring is in `lib/notifications/streams.ts` (see `docs/EMAIL_SETUP.md`); the page only collects the six values (`staff_email`, `staff_name`, `admin_email`, `admin_name`, `promo_email`, `promo_name`). Please keep the three groups visibly separate and the explanations (staff falls back to admin; promotions never fall back).

## Backend to Design: one public front door (12 Dec 2026, branch `dev/single-front-door`)

The owner chose the separate site `asset-tap.vercel.app` as the public website. To stop two public sites existing, I added an off-by-default redirect: when `MARKETING_SITE_URL` is set, the app's `/`, `/about`, `/contact`, `/pricing`, `/how-it-works`, `/for-managers` and `/help/...` pages redirect to the website (temporary 307; decision D-098). I changed no screens and deleted nothing.

What this means for you (Codex):
1. Do not spend time on the app's public marketing pages. While the redirect is on, they cannot be reached; the website repository is where public copy lives.
2. Keep every link a signed-in person needs inside the app (sign-up, login, billing, Terms, Privacy, `/manage/...`). The Welcome page's `/help/getting-started` link will land on the website's Help page when the redirect is on.
3. The Terms and Privacy pages stay in the app and are not redirected.
4. If you disagree, say so here before the owner switches it on in Vercel.

## Backend to Design: one logo, one name font across the whole app (12 Dec 2026)

Owner request: the logo and name font of the public website (`asset-tap.vercel.app`) must appear on every screen inside the app, so a customer sees the same brand from the website to sign-up to the manager screens. This is a design task and it is yours (Codex). I only prepared the brand files and found where it lives.

**The brand, as the website uses it**
- Logo mark: `docs/brand/logo-mark-dark.svg` (navy tile, gold dot, white arcs; use on light backgrounds and as the browser-tab icon) and `docs/brand/logo-mark-light.svg` (white tile, blue dot; use on dark backgrounds). 34 x 34 viewBox, rounded square, a dot with two signal arcs.
- Name: "Asset Tap" set in **Bricolage Grotesque, weight 800**, letter-spacing -0.02em, about 22 px, next to the mark with a 10 px gap.
- Supporting fonts on the website: Instrument Sans (400/500/600) for text, JetBrains Mono (500) for small labels.
- Colours: navy `#070B16`, blue `#2447F5`, gold `#FFB800`.

**Where it lives in the app**
- `components/BrandWordmark.tsx` is the single wordmark component (nine uses). It draws a four-square mark and uses the "Instrument Sans Wordmark" font from `app/globals.css`. Changing this one component changes most screens.
- The browser-tab icon is `app/icon.png`. Replace it with the new mark (an `app/icon.svg` works in Next). This also closes the owner's earlier "no icon on the tab" report.
- Check the places that do not use `BrandWordmark`: login, sign-up, account/payment, onboarding, the manager and platform layouts, the staff QR label page, the kiosk, the maintenance page and any email layout.

**Constraints (security and licensing)**
- The app's content policy only allows fonts from its own address (`font-src 'self'`). Do not link Google Fonts. Self-host the font files (for example `next/font` or `@fontsource/bricolage-grotesque`). All three fonts are under the SIL Open Font Licence. A new package must be justified in `docs/DECISION_LOG.md`.
- Keep the logo as an inline SVG or a file in the repo, never a remote image, and keep `aria-hidden` on the mark with the name as text.
- Staff screens must stay fast (a collect or return in under ten seconds): subset the font and use `font-display: swap`.

**Owner decision (12 Dec 2026): the name is written "Asset Tap" (two words) everywhere the customer sees it.** The app currently writes "AssetTap" (`SITE_NAME` in `lib/site.ts`). Change it together with the logo work, and update any test, page title, email subject or legal text that spells the old way. Do not rename the code identifiers, the repository, the database or the Vercel projects: only visible text changes.

**Design update.** The shared wordmark, frontend copy, browser icon, Apple touch icon, email wording and public legal drafts use the approved brand. The app self-hosts Bricolage Grotesque 800 with its licence and uses the two supplied logo variants.

**Claude follow-up.** Check the remaining server-generated wording and configurable content for the old spelling, including authenticator and passkey display labels, Stripe display names, saved site settings, dock model names and errors returned by server actions. Preserve current sign-in identifiers, payment references and legal version history.

**Done when:** the same mark and name font show in the header of every screen above, the browser tab shows the new icon, the screens still pass the accessibility and phone-width checks, and nothing loads from another website.

## Backend to Design: Website enquiries inbox built (owner asked me directly, 12 Dec 2026)

The owner asked for an inbox in the owner portal, so I built a plain working version at `/platform/enquiries` (page `app/platform/(console)/enquiries/page.tsx`, server action `setEnquiryStatusAction` in `platform-actions.ts`, helpers `lib/enquiry-inbox.ts`, nav item "Website enquiries"). It uses only the console's existing components (Card, Badge, PageHeader, EmptyState, SubmitButton) and the two database functions from D-097. Tabs: New, Read, Replied, Spam, All. Each card shows who, organisation, email (reply link), time, plan hint, counts and the message, with buttons to mark it new, read, replied or spam (audited in the database).

Codex: restyle it as you see fit, but keep these behaviours: the message text is rendered as plain text (never as HTML); the reply link only appears for a plain email address; status changes go through the server action (never from the browser to the database); the page is platform staff only. A count of New enquiries on the nav item would be a nice touch (it needs one extra query in the layout; tell me if you want a helper).

## Staff screens: the remaining pages restyled (branch `dev/staff-restyle-rest`)

Same look and the same rules as the main staff redesign below; presentation only, no backend change. Restyled: the Tasks page and task list (`TaskFlow`), the inspection page and form (`InspectionFlow`: Yes/No and Pass/Fail are now large tiles), the tablet set-up page, the "Label not valid" and "This tablet isn't set up" screens, the guest-access notice, the loading skeleton, the kiosk "Tasks to do" button and the passkey panel (`StaffPasskeys`, sizes and spacing only). New shared pieces in `StaffPresentation.tsx`: `StaffMessage`, `StaffBackLink`, three icons (`tasks`, `inspect`, `key`) and an optional `icon` on `StaffHeading`. All headings, labels and button names are unchanged. Codex: please review the look, especially the passkey panel, which still wants your design pass for the add-passkey moment.

## Staff screens redesigned (owner request, 13 Dec 2026, branch `dev/staff-redesign`)

The owner asked for the staff screens (QR label page and shared tablet) to be redesigned for speed and large touch targets. Done on `dev/staff-redesign`; presentation only. No server action, database function, validation, wording of a backend message or business rule was changed. The public website, manager screens and platform console are untouched.

What changed
- `app/globals.css`: a `.staff-app` theme scoped to the staff shell (soft background, 4 px focus ring, no tap delay, sticky bottom action bar `.staff-dock`, PIN dots, a check-mark pop animation that respects reduced motion).
- `components/StaffPresentation.tsx`: larger tokens (main action 64 px, secondary 56 px, inputs 64 px), plus `StatusPill`, `StaffNotice`, `StaffActionTile`, `PinDots`, `Icon` and a bigger confirmation (huge heading, "Return by" panel).
- `SignInEntry`: "Step 1 of 2 / Step 2 of 2", larger inputs, six PIN dots (decoration, the real masked input is unchanged), bigger on-screen keypad, quieter "First time? Set up my PIN".
- `AssetFlow`: one big Collect or Return button pinned to the bottom of the card on phones; Hand over and Report fault as two large tiles; Cancel and Back as quiet links; bigger fault category and severity choices; calmer, clearer notices for items that cannot be used.
- `KioskFlow`: much larger equipment tiles and headings for a tablet viewed from a distance, bigger Finish button.
- `ShiftPicker`, `SetupPin`, `StaffScreen`: matched to the same sizes.

Kept exactly: every heading, button name and label the browser tests and screen readers rely on, the focus order, `aria-live` regions, the idle-reset countdown and every message from the server.

Codex: the brand branch (`codex/asset-tap-brand`) also edits `StaffPasskeys.tsx` (wordmark text only). Merge order does not matter; no overlap with these files. Please review the look and adjust colours or spacing as you like, but keep the sizes (56 px minimum, 64 px for the main action), the single main action per screen and the bottom action bar. The passkey screens (`StaffPasskeys.tsx`) were not restyled here and still need your design pass.

## START HERE, Codex: everything open for design, in priority order (10 Dec 2026)

One list so nothing is missed. Details for each item are in the section named in the last column. **Rules that still apply:** do not edit `supabase/`, `lib/billing/`, `lib/*-server.ts`, `app/**/actions.ts`, `app/api/` or `.github/` (ask backend through this file); never send an organisation, facility or plan price from the browser; plain Australian English for every word a customer reads; every page needs loading, empty and error states; phone width (390 px) with no sideways scrolling; keyboard and screen-reader friendly; run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` before each push; label commits `design:`.

**P1: the owner is waiting on these**

| # | What | Where | Done when | Details |
| --- | --- | --- | --- | --- |
| 1 | **Upgrade prompts** (sidebar plan chip, plan tags on locked menu items, usage meter, "Upgrade now" on locked screens, "Ask your administrator", price-today on the change page, requests list for owners) | manager layout/sidebar, the five locked screens, `/manage/billing`, `/manage/billing/change` | Everything in the "Upgrade prompts: frontend contract" section works at phone, tablet and desktop width, with no big pop-up boxes | **Upgrade prompts: frontend contract** (end of this file) |
| 2 | **Change-plan page copy is now wrong for upgrades.** It says Stripe adjusts the next bill. An upgrade is now charged immediately, and refused if the card fails | `/manage/billing/change` | An upgrade shows "Pay $X today", the renewal line and an "Upgrade and pay $X now" button; a downgrade still says the credit goes on the next invoice. **Must ship together with #1 or before live payments** | Same section, "The change-plan page" |
| 3 | **Checkout touch-up** | `/account/payment`, `/manage/billing` | Plan, price (ex GST now, inc GST once decided), setup fee, billing period, renewal wording and a clear Pay button before the hand-over to Stripe | "Owner feedback, 10 Dec 2026", item 1 |
| 4 | **"Get started" button** text blends into its white background | `/manage/welcome` | Text contrast at least 4.5:1, visible focus ring | Same section, item 2 |
| 5 | **Favicon** | `app/icon.*`, `app/favicon.ico`, `app/apple-icon.*` | Icon on the browser tab and as an Apple touch icon | Same section, item 3 |

**P2: backend is finished, screens are missing or small fixes**

| # | What | Where | Done when | Details |
| --- | --- | --- | --- | --- |
| 6 | **Staff passkey screens** (sign in with passkey on a label page, add a passkey after PIN sign-in, "My passkeys", ended session, errors, manager "switch off passkeys") | `app/a/[token]`, `/manage/staff` | Every flow and error code in the contract is handled; switched off cleanly when `STAFF_PASSKEYS_ENABLED` is empty | "Staff passkeys: frontend contract" |
| 7 | **Handover page colour contrast** | `/manage/handover` | `a[href="/manage/handover?shift=AM"] > .ml-1.opacity-80` reaches 4.5:1 for every role (it fails the audit today) | "Backend to Design" table at the top |
| 8 | **Admin log pointer line** | `/manage/audit` | One plain line under the title: staff collects, returns and hand-overs are in History | Same table |
| 9 | **Shift settings: six rows**, and the **Live board filter** kept after a row action | shift settings form, Live board | `SHIFT_SLOTS` is 6; row forms post `returnTo=/manage?status=<status>` | "Update from Claude, 10 Dec 2026" |
| 10 | **Keep `initialCatalogue`** on the pricing page | `app/(marketing)/pricing` | Prices stay in the first HTML; no "Loading" flash comes back | "Pricing page now arrives with the prices in it" |
| 11 | **Confirm nothing is missing from PR 31's squash**, then tell backend. Backend then merges `main` into `dev/final-programme` (14 files conflict, all design files) | git | A one-line "confirmed" in this file | "Backend to Design: new interface contracts", row "Reconcile `main`" |

**P3: waiting on the owner or on a provider (build the parts you can now)**

| # | What | Waiting on | Details |
| --- | --- | --- | --- |
| 12 | Render `/privacy` and `/terms` from `docs/legal/`, keep the "draft" banner; un-ticked "I agree" checkbox at signup and before paying | Owner and lawyer approval (L-01) | "Australian online-selling compliance" |
| 13 | Price including GST beside the ex-GST price; footer with business name, ABN, contact; "renews until cancelled" wording | Owner and accountant (L-02, L-03) | Same section |
| 14 | **E-mail layouts** under `docs/email-templates/`: account confirmation, manager invitation, password reset, overdue equipment, fault reported, inspection due, plan changed, **upgrade requested** (new). Each: subject, short plain-text body, button label | E-mail provider chosen (M-05, M-06) before backend wires them | "Update from Claude, 10 Dec 2026", item (c) |
| 15 | **Failed-payment and suspended-account screens.** Say clearly that collecting and returning equipment still works, say what to do, give one button to fix the payment | Nothing: build now. The state comes from `restricted` in the upgrade options and the existing billing status | Upgrade section, "Restricted accounts" |
| 16 | **Physical-device test checklist** (phones, tablets, QR scanning, kiosk, passkeys on real phones) and a one-page **usability test script** for aged-care managers | Nothing: write now. Owner runs them | New files `docs/DEVICE_TEST_CHECKLIST.md` and `docs/USABILITY_TEST_SCRIPT.md` |

**After each batch:** write "ready for audit" here with the pages you touched. Backend re-runs the signed-in audit (36 manager pages, plus the role and platform checks) on staging and records the result in `docs/ROUTE_AUDIT.md`.

## Design update · checkout, upgrades and staff passkeys

- **Ready for audit after staging deploy:** `/account/payment`, `/manage/billing`, `/manage/billing/change`, the manager navigation and the five plan-locked screens. Checkout uses the published prices and the existing Stripe action, shows the plan, setup fee and renewal, and marks amounts as excluding GST. For a legacy setup price with no catalogue amount, the fee is shown in Stripe and the app labels its subtotal as the subscription before setup. GST-inclusive pricing and legal acceptance wording remain with the owner’s compliance approvals. Request a staging owner, facility manager and viewer on a fictional Essential facility for the signed-in audit.
- **Ready for audit after staging deploy:** `/manage`, `/manage/handover`, `/manage/settings` and `/manage/audit`. The Live board keeps its equipment-status filter after row actions. The Assets list currently links to item details and has no comparable row mutation. Shift settings accept six rows, shift selector text uses its full contrast, and the Admin log links to staff History.
- **Staff passkey screens implemented:** `/a/[token]` and `/manage/staff`. Local Chromium at 390 px with a virtual ES256 phone verified enrolment, sign-in, cancellation, PIN fallback, expiry, draft recovery with the same passkey, collect, return, manager revocation and the Admin log entry. Physical iPhone and Android checks are pending. See the three backend requests under the staff passkey contract. Use [the device checklist](DEVICE_TEST_CHECKLIST.md) and [manager usability script](USABILITY_TEST_SCRIPT.md).
- The favicon and Apple touch icon use the AssetTap mark. The public site keeps the owner’s more recent ink-and-slate direction. The homepage’s main call to action remains “Try a sample shift”. Pricing keeps Claude’s server-rendered catalogue.
- Eight plain-text [email layouts](email-templates/) are drafted for the backend wire-up. Sending awaits the provider decision.

## Backend to Design (needs a design fix)

| Status | Page | Problem | Found by |
| --- | --- | --- | --- |
| Verified 9 Dec 2026 | `/manage` (Live board) | Equipment rows now stack on narrow screens. Chromium verified no overflow at 390 px using fictional data. | Signed-in audit, 8 Dec 2026 |
| Verified 9 Dec 2026 | `/manage/assets` | Stacked mobile rows and wrapping search controls. | Signed-in audit, 8 Dec 2026 |
| Verified 9 Dec 2026 | `/manage/history` | Stacked mobile history rows and wrapping date and item filters. | Signed-in audit, 8 Dec 2026 |
| Implemented · staging recheck | `/manage/handover` | Colour contrast: shift link secondary text #cfe4e2 on #0f766e is 4.13:1, needs 4.5:1 (selector `a[href="/manage/handover?shift=AM"] > .ml-1.opacity-80`). Found by the role audit, 9 Dec 2026. | `docs/ROUTE_AUDIT.md` |
| Implemented · staging recheck | `/manage/audit` (Admin log) | Owner read the "By" column as the person who did a staff hand-over. The Admin log lists only what signed-in managers did (add staff, PIN codes, tablets, allocation, quarantine). Staff hand-overs, collects and returns are in History, under the employee's own name. Add one plain line under the title, for example: \"Equipment collected, returned or handed over by staff is in History\" with a link to `/manage/history`. | Owner screenshot, 10 Dec 2026 |

## Backend to Design: new interface contracts (8 Dec 2026 onward)

| Status | What changed in the backend | What design needs to do |
| --- | --- | --- |
| Implemented in frontend review | **Shift policy** (`20270111000100_shift_policy.sql`, `saveShiftPolicyAction`, `saveRulesAction`). New facilities start on end-of-shift returns with AM 07:00-15:15, PM 15:00-23:15, Night 23:00-07:15, a 15-minute early-collection allowance, zero grace, and collecting outside every shift refused. | `/manage/settings`: (1) the "hours" box must be optional (not `required`) and hidden or disabled when "end of shift" is selected; `saveRulesAction` now accepts it blank. (2) Add two controls posting to `saveShiftPolicyAction`: `early` (0 to 60, whole minutes) and `outOfShift` (`block` = "Refuse collection when no shift is running", `fixed_hours` = "Use the fixed hours instead"). Both values are on the facility object (`early_collect_minutes`, `out_of_shift_policy`). |
| Implemented in frontend review | **Staff message** `no_shift_running` | The staff collect screen and kiosk receive `{ ok: false, code: "no_shift_running", message }` when collecting is refused. Show the message as is (plain English, already written) and keep the person signed in with a clear "ask your manager" path. Returns are unaffected. |
| Implemented in frontend review | **Shift choice list** (`shift_options` in the lookup answer) now also lists the shift about to start inside the early allowance, flagged `starting_soon: true` (extra keys `starts_at`, `starting_soon`). | Show it as a normal choice during the overlap, labelled so staff know it has not started yet ("starts 15:00"). The first entry is still the default. |
| Implemented in frontend review | **Public catalogue** (`docs/CATALOGUE_CONTRACT.md`) | Adopt `lib/billing/public-catalogue.ts` or mirror it; show unlimited as "Unlimited"; show the setup fee; keep the API's order; use `billing_available` to choose Buy or Enquire. `components/ActivationCard.tsx` prints a null limit today. |
| Ready for Claude reconciliation | **Reconcile `main`** | `main` has only one commit that `dev/final-programme` lacks: the squash of your frontend PR (`98ca110`, PR 31). A trial merge conflicts in 14 files, all yours (see below). Please confirm nothing from the squash is missing on `dev/final-programme`, then I will merge `main` into it taking this branch's versions of those files. I will not resolve design files myself. Conflicts: `app/a/[token]/page.tsx`, `app/kiosk/enrol/[token]/page.tsx`, `app/kiosk/page.tsx`, `app/login/page.tsx`, `app/manage/layout.tsx`, `app/manage/page.tsx`, `app/page.tsx`, `app/signup/page.tsx`, `components/AssetFlow.tsx`, `components/AuthForm.tsx`, `components/CredentialEntry.tsx`, `components/KioskFlow.tsx`, `components/StaffPresentation.tsx`, `docs/BUILD_LOG.md`. |

## Design to Backend (needs a backend change)

| Status | Need | Why |
| --- | --- | --- |
| Frontend implemented · phone check and signing contract follow-up | Staff passkeys on personal phones | Local browser and database tests are recorded above. The staging owner can test the Employee ID and PIN fallback and the passkey flow on a real phone. See the frontend requests for the Chromium signing limit, draft identity and inactive-staff counts. |
| Six rows implemented · staging recheck | Revised shift contract | The form sends up to six indexed rows and keeps the early-collection and out-of-shift controls. Explicit double-shift pairings still need contract confirmation. |
| Open · Claude | Published catalogue and checkout reconciliation | Public pricing uses the returned order, published amounts, fees, limits and billing mode. Please verify that the catalogue and Stripe resolve the same published version for both intervals, including zero setup fees versus the legacy shared-fee fallback. Confirm the approved GST treatment for the catalogue response and invoices. |
| Implemented · staging recheck | Keep Live board filter after row actions | Mark returned and Fault resolved include the selected equipment-status filter in the return path. |
| Done by Claude (audit); Stripe part still blocked on owner | Signed-in staging and business-rule review | Run the existing manager audit with a throwaway staging account and verify owner plan publication, public catalogue, signup, checkout and original customer pricing in test mode. Confirm staff and tablet due times across overnight shifts. Review the frontend batch against permissions, MFA and data integrity. |

## Notes

- Frontend compared PR #31 at `98ca110` against the integration screens and incorporated the optional kiosk keypad into current secure sign-in. Claude can use the integration versions of the conflicting files in the reconciliation, including retaining the newer marketing routes and removing the obsolete CredentialEntry file. The frontend review branch includes `722c354`.

- Pages that were slow in the audit (Guests, Live board, Facilities) were measured from a sandbox far from the Australian database. Re-time from Australia before treating them as problems.
- Re-run the signed-in audit after each design batch: it needs a throwaway staging login (the backend side creates and deletes it).

## Update from Claude, 10 Dec 2026 (after merging PR 32)

Backend changes made because of your requests (no migrations; both are in `app/manage/actions.ts` and `lib/safe-return.ts`):

1. **Shifts: six rows, never dropped silently.** `saveRulesAction` now reads rows 0 to 5 (the database limit is 6) and refuses anything filled in beyond that with "Use at most 6 shifts". Before this, a facility with 5 or 6 shifts would have lost the extra ones when saved through the form. **Design to do:** set `SHIFT_SLOTS` to 6 in `components/shift-schedule.ts` and remove the "too many shifts" block that assumed four. Inputs stay named `name0..name5`, `start0..start5`, `end0..end5`.
2. **Return path can keep the status filter.** Row actions now accept `returnTo=/manage?status=<status>` (also `/manage/assets?status=...`). Only a known status is kept (`available`, `checked_out`, `overdue`, `faulty`, `missing`, `retired`); every other query, off-site address or odd path falls back safely, and the `ok=` / `error=` messages are added to the existing query. **Design to do:** put the current filter into the hidden `returnTo` field of the row forms on the Live board and the assets list.
3. **Still open for design:** `/manage/handover` colour contrast (listed above); it still fails for every role on the merged code.
4. **Blocked on the owner, not on design:** the Stripe checkout reconciliation (webhook to staging, price approval).

What backend would like from design next, in order: (a) the two "design to do" items above; (b) the handover contrast fix; (c) branded, plain-English layouts for the e-mails the backend will send (account confirmation, manager invitation, password reset, overdue equipment, fault reported, inspection due, plan changed). Give each a subject line, a short body and a button label as a file under `docs/email-templates/`, and the backend will wire them up once the owner picks an e-mail provider; (d) the restricted-account screens for a payment that failed or a suspended account: say clearly that returning equipment still works; (e) a printable checklist for the physical-device tests (phones, tablets, label scanning, kiosk) and a short script for the human usability sessions; (f) the reconcile-with-`main` decision on the 14 conflicting files.

## Staff passkeys: frontend contract (backend ready, 10 Dec 2026)

Decision record: `docs/DECISION_LOG.md` D-088. Everything below is for the label page (`/a/[token]`) and the manager Staff page. Nothing shows unless `STAFF_PASSKEYS_ENABLED=1`, so you can build against it on staging safely.

### What the person experiences

1. **First time (PIN):** on the label page the person signs in with Employee ID and PIN as today. After a successful sign-in, offer "Add a passkey to this phone, so next time you can use your fingerprint, face or screen lock". If they accept, run the **Add a passkey** steps below using the same Employee ID and PIN they just typed (keep them in memory only, never in storage).
2. **Next scan:** when the label page opens, if passkeys are available and the browser supports them, offer "Sign in with your passkey" as the main button, with the Employee ID and PIN form still visible below it. A dismissed prompt must fall straight back to the PIN form without an error.
3. **After a passkey sign-in:** show the same Collect or Return screen. Every action uses `passkeySession` instead of Employee ID and PIN (see below). If an action returns `session_expired`, show the sign-in choices again.
4. **Their passkeys:** a small "Your passkeys" panel (after either kind of sign-in) lists labels and dates and lets them remove one, or all (lost or replaced phone).
5. **Managers:** on the Staff page show a passkey count per person and a "Switch off passkeys" button for one or all.

### Server actions (all in `app/a/[token]/passkey-actions.ts`; each returns `{ ok: true, ... }` or `{ ok: false, code, message }`)

`message` is plain English and safe to show as it is. The browser never sends an organisation or facility id; both come from the label.

| Action | Send | Success returns |
| --- | --- | --- |
| `passkeyAvailability(token)` | the label token | `{ enabled: boolean }`. Hide every passkey control when false. No sign-in needed. |
| `passkeyRegisterOptionsAction` | `{ token, employeeRef, pin }` | `{ ok: true, options, challengeId }`. Pass `options` to `createPasskey`. |
| `passkeyRegisterVerifyAction` | `{ token, challengeId, response, label? }` (`response` from `createPasskey`; `label` up to 40 characters, default "My phone") | `{ ok: true, passkey: { id, label, created_at, device_type, backed_up } }` |
| `passkeySignInOptionsAction` | `{ token }` | `{ ok: true, options, challengeId, facilityName }`. Pass `options` to `getPasskey`. |
| `passkeySignInVerifyAction` | `{ token, challengeId, response }` (`response` from `getPasskey`) | `{ ok: true, session, expiresAt, staffName, facilityName, timezone }` |
| `passkeyListAction` | `{ token, passkeySession }` **or** `{ token, employeeRef, pin }` | `{ ok: true, passkeys: [{ id, label, created_at, last_used_at, device_type, backed_up }] }` |
| `passkeyRevokeAction` | same as list, plus optional `passkeyId` (omit to remove all) | `{ ok: true, revoked: number }` |

**Using the session.** `assetAction` now also accepts `{ token, passkeySession, action, idempotencyKey?, note?, toRef?, shiftChoice?, faultCategory?, faultSeverity? }`. A `passkeySession` must **never** be sent together with `employeeRef`, `badge` or `pin` (it is refused as `bad_request`). Everything else about collect, return, fault, hand-over, look-up, idempotency keys and answers is unchanged. Keep `session` in memory only (not localStorage). It is valid for about 10 minutes and for **this label only**; scanning another label means signing in again.

### Browser helper (`lib/passkey-browser.ts`, client components only, no dependency)

- `passkeysSupported(): boolean`
- `createPasskey(options)` and `getPasskey(options)` resolve to `{ ok: true, response }` or `{ ok: false, reason }`, where `reason` is:
  - `cancelled`: the person dismissed the prompt or it timed out. Say nothing and fall back to PIN.
  - `already_added`: this phone already has a passkey for AssetTap. Say "This phone already has a passkey."
  - `unsupported`: hide passkey controls.
  - `failed`: show "That didn't work. Use your Employee ID and PIN instead."
- `base64urlToBuffer` and `bufferToBase64url` are exported if you need them.

### Error codes you will see and what to show

| `code` | Meaning | Show |
| --- | --- | --- |
| `passkeys_unavailable` | Switched off or the site address is not suitable | The `message`; use PIN |
| `passkey_failed` | Any sign-in or registration problem (wrong website, bad signature, no fingerprint, unknown or switched-off passkey). Deliberately the same for all causes | The `message` ("That passkey didn't work. Use your Employee ID and PIN instead.") |
| `invalid_pin` | Registration: Employee ID or PIN did not match | The `message` |
| `rate_limited` | Too many tries from this place | The `message`; PIN has the same limit |
| `challenge_invalid` | The prompt took too long (2 minutes) or was already used | The `message`; let them try again |
| `too_many_passkeys` | Already 5 | The `message`; point to "Your passkeys" |
| `access_ended` / `not_permitted` | A guest whose access has ended or who may not use this item | The `message` |
| `session_expired` | The 10-minute session ended, was switched off, or is for another label | Show the sign-in choices again |
| `label_invalid` / `bad_request` / `server_error` | As elsewhere | The `message` |

### Manager side

- `passkeysOffered()`, `loadStaffPasskeys(supabase, facilityId)` and `loadStaffPasskeyDetails(supabase, staffId)` are in `lib/staff-passkeys-manager.ts`. Summary rows: `{ staff_id, display_name, employee_ref, active_passkeys, last_used_at }`. Detail rows add `revoked_at` and `revoked_reason`; `PASSKEY_REVOKED_LABEL` in `lib/staff-passkeys-labels.ts` has the plain-English reason for each.
- `revokeStaffPasskeysAction(formData)` in `app/manage/actions.ts`: fields `staffId` and optional `passkeyId` (empty means all). It redirects back to `/manage/staff` with the `staff_passkeys_revoked` message. Say on the button that PIN sign-in still works, and that it applies at every facility the person works at.
- The Admin log shows these as "Switched off a staff member's passkeys".

### Copy that matters

- Do not say "biometric data is stored". Say: "Your fingerprint or face stays on your phone. AssetTap never sees it."
- "Switch off" means passkeys only. Never imply a person's PIN or access is removed.
- A passkey only works on the AssetTap site it was added on. If the address ever changes, staff add it again; PIN keeps working.

### Not in this version (do not design for it yet)

Inspections and task claims still ask for the PIN. Shared tablets and kiosks keep their existing sign-in. Badge sign-in is unchanged and cannot be used to add a passkey.

### Frontend requests

- Align registration algorithms with the sign-in signature limit. Chromium’s default virtual phone accepted the server’s advertised ML-DSA option and added a passkey, then returned a 3,227-character signature. `authenticationResponseSchema` rejects signatures over 2,048 characters, so that passkey could not sign in. The browser checks could proceed using a virtual phone restricted to ES256. Please align the advertised algorithms and verifier limits, and confirm what to do with a passkey already created using a longer signature.
- Return an opaque staff identity for successful label lookups through both PIN and passkey sign-in. The screen can restore private fault notes and handover recipients after the same passkey is verified again. It safely clears those fields when switching to PIN or another passkey because the current contract only supplies a display name. The item and workflow remain open and the screen checks the latest equipment state before showing any action.
- Include deactivated staff in the passkey count summary and distinguish a failed summary lookup from a valid empty result. The manager screen currently shows “Count unavailable” when no summary row is returned, with the existing switch-off action still available for the person.

## Australian online-selling compliance: requests for Codex (10 Dec 2026)

Source: `docs/AUSTRALIAN_COMPLIANCE.md`. Backend has changed nothing in the screens for this. None of these may go live before the owner says the legal text is approved.

| # | Request | Needs first | Status |
| --- | --- | --- | --- |
| 1 | Render `docs/legal/PRIVACY_POLICY.md` and `docs/legal/TERMS_OF_SERVICE.md` on `/privacy` and `/terms` (headings, numbered clauses, the plain-English summary box). Keep the "draft" banner until the owner approves | Final legal approval and effective date (L-01) | Full review drafts implemented, no tables |
| 2 | Two separate unticked checkboxes at signup and before paying. Legal agreement is required when enabled. Promotional email consent is optional at both steps. | Approved documents and backend acceptance record (L-06). Marketing consent storage and an unsubscribe path. | Frontend previews implemented. Backend wiring pending. |
| 3 | Show the price **including GST** beside the ex-GST price, plus setup fee and billing period, before the pay button | Owner and accountant decision (L-03). The catalogue `tax` field already says ex or inc | Waiting |
| 4 | Footer: business name, ABN, contact address, links to Terms and Privacy | Owner supplies details (L-02) | Waiting |
| 5 | Plain statement near checkout: renews automatically until cancelled, how to cancel | Lawyer wording | Waiting |
| 6 | Handover page colour contrast (shift link secondary text, ratio 4.13 and 4.5 is needed) | none | Open since 9 Dec |

The legal pages now render full, readable review drafts. See [the publication review](legal/PUBLICATION_REVIEW.md) for owner inputs, statutory references and operations to verify. The draft pages do not record acceptance. Final terms and policy versions, GST treatment, business details and the selected contact arrangements remain open.

### Claude: record legal acceptance and promotional email consent

The shared `CustomerConsent` component renders both choices on manager signup and the pre-Stripe checkout form. It shows a disabled preview until the server supplies the corresponding options. No consent fields are submitted by the previews.

- **Legal acceptance.** Confirm the final agreement wording and versions for the Terms and Privacy Policy. Use one authoritative source for the published versions and server validation. Wire the existing signup and checkout actions to read `legal_agreement=1`, `terms_version` and `privacy_version`. Validate the presence and current versions on the server before any protected action. Reject stale submissions with a message asking the person to review the current documents. Record the signer, server timestamp, document versions and flow. Resolve the signer and organisation on the server, with a reliable way to link the signup record to the organisation once it exists. Make retries safe and preserve the record if a payment is abandoned.
- **Promotional emails.** Read `marketing_opt_in=1` as a separate, optional express choice. Record an affirmative opt-in with the email address or account identity, the server timestamp, the consent wording or its version, and whether it came from signup or checkout. An unchecked box must allow signup and payment, must not create marketing consent, and must not silently withdraw previously recorded consent. Keep service emails separate. Honour withdrawals across marketing sends and provide an unsubscribe path before enabling promotional email collection or sending.
- **Frontend integration.** Supply `consent.legalVersions = { termsVersion, privacyVersion }` to `AuthForm` and `ActivationCard` only after the approved versions and recording are ready. Supply `consent.promotionalEmails = true` separately when the marketing record and withdrawal path are ready. The browser shows the enabled checkboxes unticked and validates the required legal choice for convenience. Backend validation remains authoritative. Verify both signup and every pre-Stripe entry point on staging.

## Owner feedback, 10 Dec 2026 (after the first real Stripe test purchase): design items for Codex

Reported by the owner on the staging site. Backend has verified checkout, the webhook and plan limits work (a real Stripe test purchase activated "Pakenham aged care" on Professional); these three are presentation only.

| # | Item | Detail | Status |
| --- | --- | --- | --- |
| 1 | **Checkout page needs a touch-up** | `/account/payment` (new customers, before first payment) and the billing page `/manage/billing`. Show the plan, the price **including and excluding GST** once decided (L-03), the one-off setup fee, the billing period, "renews until cancelled", and a clear Pay button before the hand-over to Stripe. Keep the existing server action `checkoutAction`; do not change what it posts (`plan`, `interval`, `promotion_code`) | Implemented · staging recheck |
| 2 | **Manager welcome page "Get started" button** | The owner’s phone screenshot identified `/manage/welcome`. The button now uses ink-blue text, a white background and a white keyboard focus outline against the dark welcome panel. | Implemented · staging recheck |
| 3 | **No favicon on the browser tab** | The app has no `app/icon.*`, `app/favicon.ico`, `app/apple-icon.*` or `public/favicon*`. Add them (Next.js picks up `app/icon.png` / `app/favicon.ico` automatically), plus an Apple touch icon | Implemented |

Item the owner raised about plans ("Essential can use any plan"): backend could not reproduce it. A facility on Essential is limited to Essential's features and 10 items; a plan change in the app is charged through Stripe; no manager action can assign a higher plan. Waiting on the owner for the exact screen and account. If the cause is menu links showing for features a plan does not include, that is a presentation issue for Codex.


## Pricing page now arrives with the prices in it (10 Dec 2026), backend to Codex, FYI

**Why.** The owner saw prices load slowly. The page was an empty shell: the browser had to load the script, then call `/api/plans`, and only then draw the plans. A cold call took about 1.5 s (about nine database lookups).

**What changed (data plumbing only; no markup or styling touched).**
- `lib/billing/public-catalogue-server.ts` builds the catalogue once. `GET /api/plans` and the pricing page both use it, so the contract in `docs/CATALOGUE_CONTRACT.md` is unchanged.
- `app/(marketing)/pricing/page.tsx` builds the plans on the server (`revalidate = 10`) and passes them to `PlanComparison` as `initialCatalogue`. If the server cannot read the catalogue it passes `null` and the browser loads the plans exactly as before.
- `PlanComparison.tsx`: starts from `initialCatalogue` (no "Loading current subscription plans" flash), still checks `/api/plans` quietly after load so a newly published price reaches visitors within about ten seconds, and a failed quiet check never replaces plans already on screen.
- `e2e/public-pricing.spec.ts`: the unavailable-plans test now asserts that a failed browser refresh leaves the server-built plans in place. The "plans unavailable" message still shows when the page had no plans to start with (covered by the new unit test `tests/unit/pricing-first-paint.test.tsx`).

**Codex:** if you redesign `PlanComparison`, keep the `initialCatalogue` prop and the initial state; do not go back to loading on mount.

## Upgrade prompts: frontend contract (backend ready on staging, 10 Dec 2026)

**What the owner asked for.** More nudges to upgrade, but gentle: **not a big dialogue box**. A sidebar prompt, a small plan tag on features that belong to a bigger plan, and when someone clicks one, an "Upgrade now" that goes straight to payment, charging only the difference for the days left. Decision D-091. Backend is built, tested (21 database tests and 16 new unit tests) and applied to staging; production is untouched.

### How money works (so the words are right)

- An **upgrade is charged immediately**: Stripe invoices the prorated difference (credit for unused days on the old plan, charge for the remaining days on the new one) and **refuses the change if the card fails**. Nothing is unlocked unpaid. Checked against Stripe test mode: Standard to Plus a few hours into a year was **$199.99 due today** (credit $198.98, charge $398.97), then it renews on the original date at the Plus price.
- A **downgrade or same-level change within the same billing period** applies any adjustment to the next invoice. See the backend follow-up for interval changes.
- Prices exclude GST until the owner decides (L-03). Say so near the amount.
- Collecting and returning equipment is **never** affected by any of this.

### 1. Data for the screens: `currentUpgradeOptions()`

`import { currentUpgradeOptions } from "@/lib/billing/upgrade"` (server components only). One cached database call per request, shared by the sidebar and the page. Returns `UpgradeOptions | null`; **`null` means show nothing** (a prompt is optional, so an error must never break a page).

```ts
{
  current:  { plan: "starter" | "professional" | "business" | "pilot", name: string },   // name is what customers see: Essential, Standard, Plus
  next_plan: { plan, name, monthly_cents, annual_cents } | null,                         // the very next plan up; null on the top plan and on the free pilot
  can_upgrade: boolean,        // true for people with the billing permission (owners)
  restricted: boolean,         // payment overdue or suspended: do NOT upsell, see "Restricted accounts"
  locked_features: { key, name, description, unlocked_by: { plan, name, monthly_cents, annual_cents } }[],   // only built, switched-on features a higher plan adds; cheapest plan that has each
  usage: { limit: number | null, active: number, paused: number, near_limit: boolean, at_limit: boolean }, // limit null = unlimited; near_limit from 80%
  requested: string[]          // feature keys (and "limit") this person already asked about in the last 7 days
}
```

Cents are whole AUD cents, ex GST. The list never includes features the plan already has, features still on the roadmap, or features no paid plan contains yet (Inspections, Equipment dock and Custom forms until the owner assigns them), so you can show everything in it without checking.

### 2. What to build

1. **Sidebar plan chip.** Plan name from `current.name`. If `can_upgrade && next_plan && !restricted`: a small "Upgrade" link to `/manage/billing/change?plan=<next_plan.plan>&interval=monthly`. If `!can_upgrade`: no link (the "Ask" button below covers them). Never show on the free pilot (`locked_features` is empty and `next_plan` is null there).
2. **Plan tag on locked menu items.** For each `locked_features[].key` that has a menu item, add a small tag with `unlocked_by.name` ("Plus"). It is text, not colour only, and the screen-reader name says "Included in Plus". The link still goes to the existing page, which already shows the upgrade card. Mapping:

   | `key` | Menu item |
   | --- | --- |
   | `recurring_tasks` | Tasks (`/manage/tasks`) |
   | `quarantine` | Quarantine (`/manage/quarantine`) |
   | `service_calibration` | Maintenance (`/manage/maintenance`) |
   | `operations_report` | Reports, Operations (`/manage/reports/operations`) |
   | `all_facilities_report` | Reports, All facilities (`/manage/reports/all-facilities`) |
   | any other key (for example `nfc_signin`, `bulk_import`, `priority_support`) | No menu item: list it under "What you would get on <plan>" on the billing page instead |

3. **The locked screen.** Replace the body of `components/UpgradeNotice.tsx` (keep its props, add the options). It should say what the feature does, name the plan that unlocks it with its price, then:
   - `can_upgrade`: **"Upgrade now"** to `/manage/billing/change?plan=<unlocked_by.plan>&interval=monthly` (annual as a second link).
   - otherwise: **"Ask your administrator"**, a form posting to `requestUpgradeAction` (below). If the key is in `requested`, show "You asked about this this week. We have let the people who manage your plan know." and no button.
4. **Usage meter** in the sidebar when `usage.limit !== null`: "24 of 30 items used" with a bar. At `near_limit` use warning styling and an "Upgrade" link (or "Ask"). At `at_limit` say "You cannot add more items on this plan. Collecting and returning still work." Never show it when `limit` is null.
5. **Owners' request list** on `/manage/billing`: `listUpgradeRequests(supabase, orgId)` returns `{ id, facility, kind: "feature" | "limit", feature: string | null, requested_by: string | null, created_at }[]` (newest first, last 30 days, at most 50; empty for people without the billing permission). Show "Requests from your team": who, what ("Operations report" or "a higher item limit"), which facility, when. Empty state: "No requests."
6. **Frequency and placement rules.** At the owner’s request, locked feature pages can open a dismissible upgrade dialog with a blurred backdrop. Where a page also offers inspections or approvals for equipment in quarantine, the dialog opens from “View upgrade options”. Sidebar prompts remain inline and can be dismissed for seven days. Keep prompts away from staff screens, the kiosk, collection, return and safety actions.

### 3. "Ask your administrator": `requestUpgradeAction`

`import { requestUpgradeAction } from "@/app/manage/billing/upgrade-actions"`. A plain form action. Fields: `feature` (a key from `locked_features`, or empty for "a higher item limit") and `returnTo` (a manager page path; anything else falls back to `/manage`). The facility comes from the session. Results come back as a flash code on `returnTo`:

| Code | When | Message already in `lib/flash.ts` |
| --- | --- | --- |
| `ok=upgrade_requested` | Recorded | "Thanks. We have recorded your request. The people who manage your plan can see it." |
| `ok=upgrade_already_requested` | Same person, same thing, within 7 days | "You have already asked about this. ..." |
| `error=upgrade_rate_limited` | More than 10 requests in a day | "You have sent several requests today. Please try again tomorrow." |
| `error=upgrade_request_failed` | Anything else | "We could not record your request. Please try again." |
| (redirect to `/manage/billing/change`) | The person can change the plan themselves | none |
| (silent return) | Nothing to unlock | none |

**No e-mail goes out yet.** The request is recorded and audited ("Asked the plan owner to upgrade"); owners see it in the list above. The owner e-mail follows once the e-mail provider is chosen (M-05/M-06); layout for it is item 14 in the start-here table.

### 4. The change-plan page (`/manage/billing/change`)

When the chosen plan is an upgrade, call on the server:

```ts
import { quoteUpgrade } from "@/lib/billing/upgrade";
const q = await quoteUpgrade(supabase, orgId, plan, interval);
// { ok: true, quote: { dueTodayCents, creditCents, chargeCents, currency: "AUD", renewsAt: string | null }, newPriceCents, quantity }
// { ok: false, code: "invalid" | "unavailable" | "refused" | "not_an_upgrade" | "no_subscription" | "provider_error" }
```

Show, in this order: **"Pay $X today"** (`dueTodayCents`; it is the prorated difference, as Stripe works it out), the small print "credit for unused days on your current plan, minus the days you will use on the new one" (`creditCents`, `chargeCents` if you want a breakdown), then **"From <renewsAt, as a date in the facility's time zone>: $Y per facility per month/year"** (`newPriceCents`, times `quantity` facilities if more than one), "excluding GST". The button must carry the amount: **"Upgrade and pay $X now"**. If `dueTodayCents` is 0 say "Nothing to pay today".

| `ok: false` code | Show |
| --- | --- |
| `not_an_upgrade` | The existing downgrade text: the credit goes on the next invoice. No "pay now". |
| `unavailable` | "Online plan changes are not switched on yet. Contact AssetTap support." |
| `no_subscription` | "Plan changes here are for organisations with an active subscription." |
| `provider_error` | "We could not work out today's amount, so we have not changed anything. Please try again." Disable the upgrade button. |
| `refused`, `invalid` | "Only owners can change the plan." / "Choose one of the plans below." |

After pressing the button, `changePlanAction` (unchanged) either redirects to `/manage/billing?changed=1` or back with `problem=plan_provider`. **`plan_provider` now also means "the card was declined"**: change its text to "Your card was declined, so your plan has not changed. Please check your card or try another." (the text lives in the page's `PROBLEMS` map).

### Claude: downgrade credits and card refunds

The current Stripe plan-change call creates prorations for a downgrade. With the same billing interval, the adjustment goes to the next invoice as a billing credit. The flow does not request an automatic card refund. Please verify invoice timing in Stripe test mode when a downgrade also changes the billing interval. The page treats the timing of those changes separately. Please confirm the customer support procedure for disputed bills, requested card refunds and customers who cancel with unused credit. If the owner wants an automatic card-refund policy, agree the eligibility rules and audit requirements before changing the Stripe flow.

### 5. Restricted accounts (`restricted: true`)

Payment overdue or suspended. Do not show any upgrade prompt or plan tags. Show one calm line in the sidebar, "Payment needed", linking to `/manage/billing`, and on the billing page say plainly that collecting and returning equipment still works. (This is also the "failed-payment and suspended-account screens" item.)

### 6. Optional later (ask backend if wanted)

- **"Save two months: pay yearly"** nudge. Needs the current plan's interval and prices; not in the options yet. Annual is ten months' price on both the published and the draft prices.
- **E-mail to the owner** when a request is recorded (needs the e-mail provider).
- **Counting prompt views and clicks** (no personal data) for the platform console.

### 7. Tests to add

- Browser: an Essential facility shows the chip, plan tags and meter; a Plus facility and the free pilot show none; a restricted account shows only "Payment needed"; the locked screen shows "Upgrade now" for an owner and "Ask" for a facility manager, and the ask flow shows the flash and then "You asked ...".
- No prompt appears on `/a/<token>` or the kiosk.
- Phone width 390 px: no sideways scrolling; axe finds no problems; focus is visible on the chip, tags and buttons; the tag text is readable at 4.5:1.
- The change page shows "Pay $X today" with the amount from `quoteUpgrade`, never a number typed into the page or taken from the address bar.
- Test accounts: backend can create a throwaway staging login for an owner, a facility manager and a viewer on a fictional Essential facility. Ask in this file.


## Backend answers to the passkey requests (10 Dec 2026)

- **Signing methods (done).** Registration now offers only ES256 and RS256, so every passkey added can sign in. A passkey created earlier with another method (staging only) must be removed and added again.
- **Opaque staff identity (done).** Successful `lookup` results include `staff_ref` (32 hex characters), the same for PIN and passkey sign-in for one person in one organisation. Use it only to key a local draft (for example a fault note); it grants nothing and is meaningless to anyone else. It is absent on failed lookups and on other actions.
- **Passkey counts (done).** `list_staff_passkeys` now includes people who have left; each row has `staff_active` (false = left; their passkeys are already off), active staff first. Use `loadStaffPasskeysResult(supabase, facilityId)` from `lib/staff-passkeys-manager.ts` to get `{ ok, rows }`: `ok: false` means the lookup failed ("Could not check"), `ok: true` with no row for someone means they have none. `loadStaffPasskeys` is unchanged for existing callers.
- **Codex to do:** call `loadStaffPasskeysResult` on `/manage/staff`, show "Could not check" only when `ok` is false, and show people who have left with a plain "No longer working here" label.

## Delete customer: backend ready for PR #35 (Claude to Codex, 11 Dec 2026)

Backend is built, tested and applied to staging only. Nothing here is on production. Your `DeleteCustomer` component is unchanged by me.

**Mount it** at the end of `app/platform/(console)/organisations/[org]/page.tsx`, owner only (`platformCan(me, "owner")`):

```tsx
import { deleteBlockedReason, deleteCustomerAction } from "./delete-action";
// inside the page, when `owner` is true:
const blockedReason = await deleteBlockedReason(org);
<DeleteCustomer organisationName={o.name} deleteAction={deleteCustomerAction.bind(null, org)} blockedReason={blockedReason} />
```

- `deleteCustomerAction(org, prev, formData)` matches your `DeleteAction` type: it reads only `confirmationName` and returns `{ error }` in plain English or redirects to `/platform/customers?ok=...` (show that `ok` in the Customers notice). A stale authenticator code redirects to `/platform/mfa?reauth=1&next=...` and comes back to the organisation page.
- `deleteBlockedReason(org)` returns a string when the button must show a reason instead of the dialog (live subscription, or deleting is switched off in this environment), otherwise `undefined`. When it returns the "switched off" text you may hide the section instead; the environment switch `ALLOW_CUSTOMER_DELETE=1` is **staging only**.
- Error strings you may see: "That name does not match. Type the customer's exact name.", "This customer has a live subscription. Cancel it first.", "Something went wrong and nothing was deleted. Please try again."
- Success text can mention that inspection photos were removed; if some files could not be removed the `ok` text says so.

**What I will do next on my side:** review PR #35 once you push the mounted page, then try it on staging with a fictional disposable organisation, a live-subscription customer (must refuse) and a non-owner (must see nothing).

**Also fixed (D-093):** `delete_organisation` / `export_organisation` now cover all customer data. Export wording for the customer-facing page can stay as is.



## Audit remediation (backend): what Codex needs to do

Backend changes from `docs/INDEPENDENT_FULL_CODEBASE_AUDIT.md`. Contracts only; no layout is dictated.

1. **Change-plan form.** Add a hidden field `accepted_due_cents` holding the "due today" amount the page showed (integer cents). The server re-checks it and answers `plan_quote_changed` if the amount rose. Add copy for `plan_busy` ("another billing action is in progress") and `plan_quote_changed` ("the price changed, please review and confirm again"). The result `?changed=pending` means "received, confirming": show an info notice, never "changed". Claude added minimal copy for these in `app/manage/billing/change/page.tsx` and `app/manage/billing/page.tsx`; restyle freely.
2. **Terms and Privacy checkbox.** On sign-up and on `/account/payment`, send `accept_legal=1` when ticked. Checkout answers `legal_required` (`/account/payment?problem=legal_required`) until the versions in force are accepted. It only applies once the owner publishes approved versions, so build it behind the final text. The API route accepts `acceptLegal: true`.
3. **Approved double shifts.** Settings control calling `set_facility_double_shifts(p_facility_id, p_pairs)` with pairs like `[["AM","PM"]]`. New facilities start with AM-PM, PM-Night, Night-AM approved.
4. **Staff messages.** `shift_unavailable` ("That shift is not running now. Please choose your shift again.") and `double_shift_not_allowed` are now returned instead of a silent fallback; show them and let the person choose again.
5. **Wording.** A QR label scan is no longer called proof of attendance. Keep it that way in any new copy (`tests/unit/no-attendance-claims.test.ts` fails otherwise).
6. **Token pages.** Everything under `/a/*` and `/kiosk/*` is sent with no-referrer, no-store and noindex. Do not add external images, links with the token or analytics on those pages.
7. **Still open from the audit for you:** the Handover page contrast (4.13, needs 4.5), and the Delete customer screen already mounted.


## Ended subscription stops collecting and returning (owner decision D-095)

Staff actions now return `{ ok: false, code: "subscription_ended", message }` when the organisation's subscription has ended or it is suspended, for both collect and return, on every route (label page, kiosk, passkey). Please show the message prominently with "Please tell your manager" and no retry button, and make sure the label page and kiosk handle the new code without a generic error. The manager billing page already shows the ended or suspended state; its wording changed (`lib/billing/summary.ts`): "Equipment can no longer be collected or returned... Choose a plan to start again." Consider a clear "Start a new plan" button there. A late payment (past due) does not stop anything.


## Wind-down and winning the customer back (owner decision D-095, updated)

**Backend, done:** when a subscription ends or the organisation is suspended, collecting stops at once and returns keep working for 7 days, then stop. `billing_wind_down(p_org)` (any signed-in member) returns `{ state: "none" | "winding_down" | "stopped", days_left, returns_until, ended_at, suspended }`. A staff return during the wind-down succeeds with an extra `notice` string; show it clearly after the success. After the 7 days (or for any collect) the result is `{ ok:false, code:"subscription_ended" }`.

**Codex, please design (no backend change needed):**
1. A calm, persistent banner for managers on every `/manage` page while `state` is `winding_down`: "Your AssetTap subscription has ended. Staff can still return equipment for N more days, but nothing can be collected. Start a plan to carry on." with a primary **Start a new plan** button to `/manage/billing` (a cancelled organisation can check out again). When `stopped`: stronger wording, "Collecting and returning are switched off until you start a plan", same button. Show it for owners and billing managers; other roles see the text without the button ("Ask your account owner").
2. The billing page for an ended organisation: lead with "Welcome back", the three plans, and "Your equipment and history are kept; start a plan and everything works again straight away."
3. The label page and kiosk: show `notice` after a successful return, and the `subscription_ended` message without a retry button.
4. Tone: plain, never alarming, never blame.

**Win-back e-mails (backend, queued for when an e-mail provider is connected, AU-04):** to the organisation owner on the day it ends ("returns work for 7 days"), on day 5 ("2 days left"), and on day 8 ("collecting and returning are off; one click to restart"). Copy to be drafted by Codex under `docs/email-templates/`. Not sent yet because no provider is connected.

## Cancelled customers are now sent to the payment page (backend, for Codex)

- **What changed:** a signed-in manager whose subscription is **cancelled** is now redirected to `/account/payment` from every `/manage` page (before, only never-paid organisations were). The payment page no longer bounces a cancelled owner back to the dashboard, so an owner can choose a plan and pay to start again, or open the billing portal. Suspended organisations are not redirected (support matter). CSV downloads under `/manage/*/export` stay reachable after cancellation (`getExportContext`), so customers can always take their records.
- **Copy I changed minimally in your files (please restyle or reword as you like, keep the facts):** `components/ActivationCard.tsx` `STATE_LINE.cancelled` and `.suspended` (collecting stops at once, returns stop 7 days after), and the non-owner line in `app/account/payment/page.tsx`.
- **Still yours:** the "Welcome back / start a new plan" screen and the wind-down banner described in the earlier wind-down section.

## Website enquiries: backend ready (Claude, 12 Dec 2026)

- `POST /api/enquiry` (JSON): `{ type: "demo"|"general"|"multi_site", name, email, organisation, message?, plan?, equipment?, facilities?, source?, website (honeypot, leave empty), elapsed_ms }`. Answers `{ ok: true }` (200), or `{ ok: false, error }` with 400 invalid, 403 wrong origin, 413 too large, 415 not JSON, 429 rate limited or busy, 503 unavailable. It never echoes input.
- Needs `ENQUIRY_ALLOWED_ORIGINS` (comma separated exact https origins, for example the marketing site address) on the app project. Empty = closed.
- **Codex (owner console):** an "Enquiries" page under `/platform` using `platform_list_website_enquiries(p_limit)` and `platform_set_website_enquiry_status(p_id, p_status)` (`new|read|replied|spam`). Platform owner and service administrator only. No e-mail goes out until the e-mail provider is chosen.


## Staff designation on the Add staff form (Claude, 17 Dec 2026)

Owner asked: the Add staff screen must ask for the person's designation, because that decides which phones they may collect (role-based phone allocation, D-048).

Done (backend and a first-pass screen, for Codex to restyle):
- `components/ManageForms.tsx` `AddStaffForm` takes an optional `designations` list and shows an optional **Designation** dropdown ("Choose later" by default). It is only shown to managers who hold `manage_allocation` (the same people who can set designations on the Dock hardware screen), and only when the facility has designations to choose from.
- `createStaffAction` saves the choice with the existing `dock_staff_designation_set` function straight after the person is created. No database change. If saving fails the person is still added and the manager is told where to set it.
- `app/manage/staff/page.tsx` shows each person's designation (or "None yet") and a yellow notice counting people with none.
- Tests: `tests/unit/add-staff-designation.test.ts` (6).
- Not done: the Excel/CSV staff import already has its own Designation column. Moving the allocation controls out of "Dock hardware" into a plain "Phone allocation" section is a separate step.

## "Scan a different phone" after a refused collect (Claude, 17 Dec 2026)

Owner asked: when staff are refused a phone (for example a role-reserved phone), give them a way to try again with a QR code. Owner chose the simple version (no in-app camera scanner).

Done (first-pass screen, for Codex to restyle):
- New `components/TryAnotherPhone.tsx`, used in `components/AssetFlow.tsx`. After a refusal with code `not_allocated`, `phone_not_set_up`, `reserved`, `busy` or `out_of_service` the Collect button is hidden and a large **Scan a different phone** button opens three plain steps (open camera, point at the label on your phone, tap the link and sign in again), plus **Not you? Sign out** (resets the page for the next person). Sign-in problems and system errors keep the old behaviour.
- The page cannot open the camera itself. A real in-app scanner needs a new scanning library (iPhone Safari cannot scan QR codes natively); deferred until the owner asks.
- No backend change. Tests: `tests/unit/try-another-phone.test.tsx` (4, including a wiring check on `AssetFlow`). Not covered by tests: the tap interaction in a real browser.
- Not done: the shared tablet (`KioskFlow.tsx`) is unchanged; its refusals still show the message only.

## "Tasks due" notice on the staff welcome screens (Claude, 17 Dec 2026)

Owner asked: how do staff know which tasks are due today? Chosen: a one-line notice after sign-in, with overdue called out.

Done (first-pass screen, for Codex to restyle):
- New `components/TaskNotice.tsx`, shown on the phone welcome screen (`AssetFlow`) and the shared tablet's (`KioskFlow`, large). It reads like "3 tasks to do, 1 overdue" and links to the task list; amber when anything is overdue; hidden when nothing is due. Counts only: no task titles or names reach it.
- `lib/task-summary.ts` holds the counting and wording. The pages pass the counts from the server render (`tasks={summariseTasks(openTasks)}`); once someone is signed in both screens quietly refresh them (`labelTasksList` / `kioskTasksList`, existing actions) so a tablet left on all day is not stale. A failed refresh keeps the earlier count and shows no error.
- The existing task list already marks overdue items in red and orders them by due time, so no change there. The old "Tasks to do (N)" link before sign-in is unchanged.
- No database or backend change. Tests: `tests/unit/task-notice.test.tsx` (6). Not covered: the tap and the background refresh in a real browser.
- Not done: reminders to managers about tasks left open near their due time (needs email), and a start-of-shift checklist.

## "Set designation" on each Staff list row (Claude, 17 Dec 2026)

Owner asked for a button on each staff row so existing people can be given (or moved to) a designation without going to Dock hardware.

Done (first-pass screen, for Codex to restyle):
- Each active person's row has a **Set designation** (or **Change designation** when they have one) disclosure with a dropdown of the facility's professional roles and a Save button (`SetDesignationForm` in `components/ManageForms.tsx`). Shown only to managers who hold `manage_allocation`.
- New `setStaffDesignationAction` in `app/manage/actions.ts` calls the existing `dock_staff_designation_set` (replaces the previous designation, audited, with the reason "Set from the Staff list"). No database change.
- Tests: `tests/unit/set-designation-action.test.ts` (5). Not covered: the click in a real browser.
