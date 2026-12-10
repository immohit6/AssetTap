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
| For design review · Claude | Staff passkeys on personal phones | Enrol only after existing staff verification. Confirm the WebAuthn registration and sign-in contracts, facility and staff binding, server-side challenge and verification, revocation, recovery, rate limits and audit. Keep Employee ID and PIN as the fallback and keep shared tablets on the existing sign-in flow. AssetTap would store the public credential, with device verification handled by the phone or passkey provider. |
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

