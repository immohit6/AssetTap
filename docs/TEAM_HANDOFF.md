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
| (none yet) | | |

## Notes

- Pages that were slow in the audit (Guests, Live board, Facilities) were measured from a sandbox far from the Australian database. Re-time from Australia before treating them as problems.
- Re-run the signed-in audit after each design batch: it needs a throwaway staging login (the backend side creates and deletes it).
