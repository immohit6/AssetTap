# Visual regression report (Stage 10)

**What exists:** a structural regression test, `e2e/responsive-audit.spec.ts`. For ten pages (home, pricing, about, contact, for managers, how it works, getting started, login, sign-up, style guide) at 360, 390, 768, 1024, 1440 and 1920 px it fails on: sideways scrolling, any WCAG A/AA axe violation (home, pricing, style guide), and any button, field or select under 44 px tall. It also checks a phone rotating between portrait and landscape.

**Result, 8 Dec 2026 (Chromium, production build):** 7 tests passed (6 widths plus rotation). The style-guide and menu tests passed on phone, tablet and desktop projects.

**What does not exist:** pixel-comparison screenshots. Baselines depend on the operating system's fonts, so they are unreliable across machines, and none were generated. Layout breakage is caught by the structural checks; a purely cosmetic change (colour, spacing) is not. Recommendation: generate baselines in CI on one fixed runner before the pilot and review diffs by eye.

**Not covered:** Firefox and WebKit (Stage 11.5), signed-in manager and owner pages, real devices.

## Commercial frontend pass, 9 December 2026

Compared the production-mode local builds of baseline `4f3b443` and the commercial frontend branch. The final Chromium rerun recorded 108 layout observations at 360, 390, 768, 1024, 1440 and 1920 px, with zero document overflow. Axe scans on sampled phone and desktop states reported zero violations. The browser run produced 40 after screenshots and reported zero workflow errors. The owner matrix scrolls within its own comparison region on small screens.

The screenshots cover owner dashboard, plan builder and versions, manager dashboard and Live board, shift rules, staff collection and return, kiosk, homepage, pricing, registration and onboarding. Management pages used fictional signed-in service fixtures. Staff and tablet transactions used a disposable PostgreSQL database. The screenshot index and both sets of captures are in the workspace under `AssetTap-preview/commercial-launch`.

The targeted Playwright runs passed 22 desktop cases and two phone cases. Coverage includes six responsive widths, orientation, keyboard inputs, plan availability and signup intent, kiosk privacy and server-confirmed shifts. Existing structural checks remain in the repository. These before-and-after images are a review baseline. Firefox and WebKit downloads were denied by the environment, and physical device and human checks remain separate.

The 108-observation sweep was repeated successfully after integrating Claude's contract checkpoint `722c354`. The final screenshots include the new early-collection and out-of-shift policy. The 14 relevant Chromium tests for catalogue, shifts and kiosk were rerun and passed on that build.
