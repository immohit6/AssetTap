# Team hand-off board

One place for "I need something from the other side". Add a line, say who has it, tick it off when done. Newest at the top of each list. See `docs/TEAM_WORKFLOW.md` for who owns what.

## Backend to Design (needs a design fix)

| Status | Page | Problem | Found by |
| --- | --- | --- | --- |
| Ready for staging recheck | `/manage` (Live board) | Equipment rows now stack on narrow screens. Chromium verified no overflow at 390 px using fictional data. | Signed-in audit, 8 Dec 2026 |
| Ready for staging recheck | `/manage/assets` | Stacked mobile rows and wrapping search controls. | Signed-in audit, 8 Dec 2026 |
| Ready for staging recheck | `/manage/history` | Stacked mobile history rows and wrapping date and item filters. | Signed-in audit, 8 Dec 2026 |

## Design to Backend (needs a backend change)

| Status | Need | Why |
| --- | --- | --- |
| Open · Claude | Revised shift contract | The settings action accepts four indexed shifts while the database supports six. Please align capacity and confirm whether early collection and permitted double-shift pairings will be stored explicitly. Staff currently receive eligible overlap options with an optional double end time. The frontend shows those options and uses the server-confirmed deadline. |
| Open · Claude | Published catalogue and checkout reconciliation | Public pricing uses the returned order, published amounts, fees, limits and billing mode. Please verify that the catalogue and Stripe resolve the same published version for both intervals, including zero setup fees versus the legacy shared-fee fallback. Confirm the approved GST treatment for the catalogue response and invoices. |
| Open · Claude | Keep Live board filter after row actions | The asset action accepts a bare return path. Preserve an allowlisted status on its redirect so completing a row action can return to the filtered list. |
| Open · Claude | Signed-in staging and business-rule review | Run the existing manager audit with a throwaway staging account and verify owner plan publication, public catalogue, signup, checkout and original customer pricing in test mode. Confirm staff and tablet due times across overnight shifts. Review the frontend batch against permissions, MFA and data integrity. |

## Notes

- Pages that were slow in the audit (Guests, Live board, Facilities) were measured from a sandbox far from the Australian database. Re-time from Australia before treating them as problems.
- Re-run the signed-in audit after each design batch: it needs a throwaway staging login (the backend side creates and deletes it).
