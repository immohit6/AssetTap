# Visual regression report (Stage 10)

**What exists:** a structural regression test, `e2e/responsive-audit.spec.ts`. For ten pages (home, pricing, about, contact, for managers, how it works, getting started, login, sign-up, style guide) at 360, 390, 768, 1024, 1440 and 1920 px it fails on: sideways scrolling, any WCAG A/AA axe violation (home, pricing, style guide), and any button, field or select under 44 px tall. It also checks a phone rotating between portrait and landscape.

**Result, 8 Dec 2026 (Chromium, production build):** 7 tests passed (6 widths plus rotation). The style-guide and menu tests passed on phone, tablet and desktop projects.

**What does not exist:** pixel-comparison screenshots. Baselines depend on the operating system's fonts, so they are unreliable across machines, and none were generated. Layout breakage is caught by the structural checks; a purely cosmetic change (colour, spacing) is not. Recommendation: generate baselines in CI on one fixed runner before the pilot and review diffs by eye.

**Not covered:** Firefox and WebKit (Stage 11.5), signed-in manager and owner pages, real devices.
