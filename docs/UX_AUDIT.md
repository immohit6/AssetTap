# UX audit (Stage 10), 8 December 2026

Plain statement of what was and was not done. Items are marked **Done**, **Partly** or **Not done**.

| Programme item | Status | Evidence / note |
| --- | --- | --- |
| Unified design system (teal #0F766E, dark #0A3D39, background #F8FAFC) | Done | Tokens already matched; documented in `docs/DESIGN_SYSTEM.md`; `/design-system` page |
| Manager sidebar with seven groups | Done | `lib/manage-nav.ts`, `tests/unit/manage-nav.test.ts` (no link lost, permission filtering), `e2e/design-system.spec.ts` (seven groups, 44 px targets, Menu button, axe) |
| Live board views | Partly | Board existed (Stage 1); no new views were added in this stage |
| Owner console and plan-builder matrix | Partly | Owner pages were extended in Stages 2 to 9 (overrides, pilots, health, emergency); no new matrix redesign here |
| Staff and kiosk polish, 44 px targets | Partly | Existing kiosk and staff flows keep the existing e2e and axe tests; the new audit checks buttons and inputs at six widths on public pages only |
| Operational screens | Partly | Stage 1 to 4 work (notifications, reports); not re-polished here |
| Report charts | Done earlier | Stage 1.6 CSS bar chart and presets |
| Marketing site refinement | Done earlier | Stage 5 |
| Interaction consistency | Partly | Shared components used; no sweep of every manager page |
| Final audit at 360/390/768/1024/1440/1920 | Done for public pages and the style guide | `e2e/responsive-audit.spec.ts`: no sideways scroll, axe clean, buttons and inputs at least 44 px |
| WCAG 2.2 AA | Partly | Automated axe checks (WCAG 2.0 to 2.2 AA rules) pass where run. Automated checks find only part of what a person finds; a manual screen-reader review is not done |

## Known gaps
- **Signed-in manager and owner screens were not visually checked in a browser** (no staging login available in this session). The new menu is covered by unit tests and by the style-guide sample, not by a real signed-in page.
- No physical device or screen-reader testing (see Stage 11 checklists).
- No pixel-level visual regression baseline exists (see `docs/VISUAL_REGRESSION_REPORT.md`).
