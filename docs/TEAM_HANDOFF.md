# Team hand-off board

One place for "I need something from the other side". Add a line, say who has it, tick it off when done. Newest at the top of each list. See `docs/TEAM_WORKFLOW.md` for who owns what.

## Backend to Design (needs a design fix)

| Status | Page | Problem | Found by |
| --- | --- | --- | --- |
| Verified 9 Dec 2026 | `/manage` (Live board) | Equipment rows now stack on narrow screens. Chromium verified no overflow at 390 px using fictional data. | Signed-in audit, 8 Dec 2026 |
| Verified 9 Dec 2026 | `/manage/assets` | Stacked mobile rows and wrapping search controls. | Signed-in audit, 8 Dec 2026 |
| Verified 9 Dec 2026 | `/manage/history` | Stacked mobile history rows and wrapping date and item filters. | Signed-in audit, 8 Dec 2026 |
| Open | `/manage/handover` | Colour contrast: shift link secondary text #cfe4e2 on #0f766e is 4.13:1, needs 4.5:1 (selector `a[href="/manage/handover?shift=AM"] > .ml-1.opacity-80`). Found by the role audit, 9 Dec 2026. | `docs/ROUTE_AUDIT.md` |
| Open | `/manage/audit` (Admin log) | Owner read the "By" column as the person who did a staff hand-over. The Admin log lists only what signed-in managers did (add staff, PIN codes, tablets, allocation, quarantine). Staff hand-overs, collects and returns are in History, under the employee's own name. Add one plain line under the title, for example: \"Equipment collected, returned or handed over by staff is in History\" with a link to `/manage/history`. | Owner screenshot, 10 Dec 2026 |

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
| Backend ready · design to build screens | Staff passkeys on personal phones | Backend built and tested (decision D-088, contract below). It is switched off until `STAFF_PASSKEYS_ENABLED=1`, so nothing shows in production. Design: build the screens from the contract in "Staff passkeys: frontend contract" at the end of this file. Employee ID and PIN stay the fallback and shared tablets are unchanged. |
| Done by Claude, design to finish | Revised shift contract | The new early-collection and out-of-shift controls are wired to your action. The settings action still accepts four indexed shifts while the database supports six. Please align capacity and confirm the contract for explicit double-shift pairings. Staff see the server choices and confirmed deadline. |
| Open · Claude | Published catalogue and checkout reconciliation | Public pricing uses the returned order, published amounts, fees, limits and billing mode. Please verify that the catalogue and Stripe resolve the same published version for both intervals, including zero setup fees versus the legacy shared-fee fallback. Confirm the approved GST treatment for the catalogue response and invoices. |
| Done by Claude, design to finish | Keep Live board filter after row actions | The asset action accepts a bare return path. Preserve an allowlisted status on its redirect so completing a row action can return to the filtered list. |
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



## Australian online-selling compliance: requests for Codex (10 Dec 2026)

Source: `docs/AUSTRALIAN_COMPLIANCE.md`. Backend has changed nothing in the screens for this. None of these may go live before the owner says the legal text is approved.

| # | Request | Needs first | Status |
| --- | --- | --- | --- |
| 1 | Render `docs/legal/PRIVACY_POLICY.md` and `docs/legal/TERMS_OF_SERVICE.md` on `/privacy` and `/terms` (headings, numbered clauses, the plain-English summary box). Keep the "draft" banner until the owner approves | Owner approval (L-01) | Design to build |
| 2 | Required, **un-ticked** checkbox at signup and before paying: "I agree to the Terms of Service and Privacy Policy", each linked in a new tab | Backend record (L-06). Build the checkbox now; the action to record it comes next | Design to build |
| 3 | Show the price **including GST** beside the ex-GST price, plus setup fee and billing period, before the pay button | Owner and accountant decision (L-03). The catalogue `tax` field already says ex or inc | Waiting |
| 4 | Footer: business name, ABN, contact address, links to Terms and Privacy | Owner supplies details (L-02) | Waiting |
| 5 | Plain statement near checkout: renews automatically until cancelled, how to cancel | Lawyer wording | Waiting |
| 6 | Handover page colour contrast (shift link secondary text, ratio 4.13 and 4.5 is needed) | none | Open since 9 Dec |

Backend will provide a `recordTermsAcceptanceAction` (organisation id comes from the server, never the browser) once L-06 is approved; the checkbox needs to post `terms_version` and `privacy_version` as hidden fields supplied by the page from one constants file, so they cannot drift from the published documents.

## Owner feedback, 10 Dec 2026 (after the first real Stripe test purchase): design items for Codex

Reported by the owner on the staging site. Backend has verified checkout, the webhook and plan limits work (a real Stripe test purchase activated "Pakenham aged care" on Professional); these three are presentation only.

| # | Item | Detail | Status |
| --- | --- | --- | --- |
| 1 | **Checkout page needs a touch-up** | `/account/payment` (new customers, before first payment) and the billing page `/manage/billing`. Show the plan, the price **including and excluding GST** once decided (L-03), the one-off setup fee, the billing period, "renews until cancelled", and a clear Pay button before the hand-over to Stripe. Keep the existing server action `checkoutAction`; do not change what it posts (`plan`, `interval`, `promotion_code`) | Design to build |
| 2 | **Home page "Get started" button (white on green)** | Colour and contrast CSS fix. The text must meet 4.5:1 against the green, with a visible focus ring | Design to build |
| 3 | **No favicon on the browser tab** | The app has no `app/icon.*`, `app/favicon.ico`, `app/apple-icon.*` or `public/favicon*`. Add them (Next.js picks up `app/icon.png` / `app/favicon.ico` automatically), plus an Apple touch icon | Design to build |

Item the owner raised about plans ("Essential can use any plan"): backend could not reproduce it. A facility on Essential is limited to Essential's features and 10 items; a plan change in the app is charged through Stripe; no manager action can assign a higher plan. Waiting on the owner for the exact screen and account. If the cause is menu links showing for features a plan does not include, that is a presentation issue for Codex.


## Pricing page now arrives with the prices in it (10 Dec 2026), backend to Codex, FYI

**Why.** The owner saw prices load slowly. The page was an empty shell: the browser had to load the script, then call `/api/plans`, and only then draw the plans. A cold call took about 1.5 s (about nine database lookups).

**What changed (data plumbing only; no markup or styling touched).**
- `lib/billing/public-catalogue-server.ts` builds the catalogue once. `GET /api/plans` and the pricing page both use it, so the contract in `docs/CATALOGUE_CONTRACT.md` is unchanged.
- `app/(marketing)/pricing/page.tsx` builds the plans on the server (`revalidate = 10`) and passes them to `PlanComparison` as `initialCatalogue`. If the server cannot read the catalogue it passes `null` and the browser loads the plans exactly as before.
- `PlanComparison.tsx`: starts from `initialCatalogue` (no "Loading current subscription plans" flash), still checks `/api/plans` quietly after load so a newly published price reaches visitors within about ten seconds, and a failed quiet check never replaces plans already on screen.
- `e2e/public-pricing.spec.ts`: the unavailable-plans test now asserts that a failed browser refresh leaves the server-built plans in place. The "plans unavailable" message still shows when the page had no plans to start with (covered by the new unit test `tests/unit/pricing-first-paint.test.tsx`).

**Codex:** if you redesign `PlanComparison`, keep the `initialCatalogue` prop and the initial state; do not go back to loading on mount.
