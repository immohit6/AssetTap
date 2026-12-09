# Commercial launch frontend review

The frontend review branch started at `dev/final-programme` commit `4f3b443`. PR #31 was squash-merged into `main` at `98ca110`. The branches diverged at `1b1cac1`. The integration branch has newer implementations of manager navigation, staff sign-in and the public website. This batch extends those versions and restores the optional shared-tablet PIN keypad using the current two-step sign-in. The current integration versions supersede the older single-credential form and page implementations. The review branch also includes Claude’s contract checkpoint `722c354`.

## Changes in this batch

| Area | Result |
| --- | --- |
| Shifts | Editable schedule cards, native times, duration and overnight labels, a 24-hour view with overlap windows, opt-in drafts, unsaved status and grace. The collection policy supports early collection and the server’s two out-of-shift choices. Fixed-hour inputs are scoped to the fixed-hour rule. |
| Pricing | Catalogue order, published setup fees and limits, monthly and annual amounts, equipment-fit links, and mode-specific signup or enquiry actions. Unreleased entries are explicitly labelled. The selected plan and interval pass through to registration. |
| Owner console | Grouped navigation and breadcrumbs, business metrics with explicit unavailable states, plan comparison and feature matrix, pricing versions and a review of saved draft versus published values. Existing MFA and publication actions remain in control. |
| Manager | Equipment attention and filter hierarchy, clearer refresh and error states, notification link accessibility, and responsive QR label previews with the existing print rules. |
| Staff and kiosk | Eligible shift choices, server-confirmed due dates on collection, clear return confirmation, an optional tablet keypad and recovery for connection failures in tasks and inspections. |
| Website | Compact phone demo, clearer manager and enquiry actions, a scannable getting-started guide, responsive footer and consistent public account branding. |

## Dependencies for launch approval

- [ ] Claude reviews the frontend batch for permission, MFA, business-rule and data integrity regressions. The review requests and concrete contract gaps are in [the team handoff](TEAM_HANDOFF.md).
- [ ] Confirm the contract for explicit double-shift pairings. Verify six-row edits once the save action supports them. The early-collection and out-of-shift policies now use Claude’s existing actions.
- [ ] On signed-in staging, publish an approved test version and follow it through the owner preview, public pricing, registration and Stripe test checkout. Check annual and monthly totals, setup fees, GST and historical customer pricing. The local catalogue fixture verifies presentation and journey wiring.
- [ ] Recheck the latest hosted Live board, equipment and history layouts at phone width with a throwaway staging login.
- [ ] Run the physical-device and human usability checklists separately. Review commercial launch prerequisites in [the owner register](FINAL_OWNER_ACTIONS.md).

No production deployment or live billing activation was part of this work. The backend remains under the existing team ownership agreement.

## Validation

- Production build, TypeScript and lint passed. Lint reports two existing warnings in backend-owned files.
- The full unit and database suite passed 1,581 tests with a disposable real PostgreSQL server.
- The targeted Chromium runs passed 24 tests. The local browser evidence also covers 108 viewport observations, with zero document overflow or reported axe violations in the final run.
- The local journey carried an annual plan from public pricing to the correct registration screen. Real local staff transactions confirmed collection, due time, return and kiosk reset. The settings draft experiment confirmed opening suggestions and discarding edits without a save.
- The hosted staging URL returned a network-policy denial from the Cloud environment. Signed-in staging and test checkout are open. Firefox and WebKit binaries were unavailable after attempted downloads.

### Contract integration verification

The combined build uses the shared public catalogue validator and plan-level checkout flag, the owner plan preview from the same server projection, and the existing shift policy action. In the local signed-in fixture, published Essential version 2 showed the same $49.00 setup fee in the owner comparison and public pricing and carried the monthly choice into registration. This was a fixture check. The real test-mode publication and payment confirmation are still on the approval checklist.

The backend report confirms both migrations were applied to the staging database. Its signed-in rerun of the prior integration build checked 36 manager pages and found no mobile overflow or axe violations. This review branch still needs its own deployed staging walkthrough. The final 108-observation screen sweep and 14 focused catalogue, shift and kiosk browser cases passed again on the integrated build.

The final integrated unit and database run passed 1,612 tests across 139 files, using the disposable PostgreSQL server for the real-database cases.

### Follow-up to the full browser job

The full local Chromium run reproduced the same pricing FAQ regression in the phone, tablet and desktop projects. All other runnable tests passed (208 passed, 26 intentionally skipped). The public pricing FAQ again states the existing free-trial policy. A fresh production build passed the three focused assertions.
