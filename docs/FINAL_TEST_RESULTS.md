# Final test results

Run on 8 December 2026 on branch `dev/final-programme` at the commit that precedes the final report commit (recorded in `FINAL_DEVELOPMENT_REPORT.md`). Real command output; nothing estimated. Environment: one cloud container, Node 22, local Postgres 16.

| Check | Command | Result |
| --- | --- | --- |
| Types (strict) | `npm run typecheck` | Pass |
| Lint and server-secret scan | `npm run lint` | 0 errors; 3 warnings at that run (one new in a test file, since fixed; two older ones remain) |
| Production build and secret check | `npm run build` | Pass |
| Unit, database (emulated) and real-Postgres tests | `TEST_DATABASE_URL=... npm test` | **135 files, 1,575 tests passed, 0 failed** |
| Browser, accessibility, security headers, responsive audit (Chromium; phone, tablet and desktop projects) | `npm run test:e2e` | **199 passed, 20 skipped, 0 failed** (skips are tests that deliberately run in one project only, plus 4 long-standing conditional skips) |
| Dependency vulnerabilities (production) | `npm audit --omit=dev` | 0 vulnerabilities |
| Migrations additive, none edited | `node scripts/migration-lint.mjs` | Pass |
| Upgrade rehearsal from the production state | `node scripts/rehearse-upgrade.mjs` | 93 passed, 0 failed |
| Backup and restore rehearsal | `node scripts/restore-rehearsal.mjs` | All 5 checks passed; backup 0.4 s, restore 1.8 s (2 MB, local) |
| Concurrency | `tests/db/concurrency.pg.test.ts` in the real-Postgres run | Pass |
| Tenant isolation and privileges | `rls.test.ts`, `privilege-catalogue.test.ts`, simulation, failure-recovery | Pass |
| Commercial entitlements and consistency | `entitlements`, `billing*`, `commercial-consistency` | Pass |
| Aged-care simulation | `aged-care-simulation.test.ts` | 20 passed |
| Performance (Stage 8, not re-run) | `scripts/load-test.mjs` etc. | Measured earlier today: p95 under 1 s to 500 simultaneous users; 1.6 s at 1,000; 0 duplicates, 0 failures |

## Not run, and why
| Item | Reason |
| --- | --- |
| Firefox, WebKit | Not installable in this sandbox; the Playwright config adds them when `E2E_ALL_BROWSERS=1` on a machine that can download them |
| Physical devices, human usability | Need people and hardware (owner) |
| Real Stripe, real e-mail | No test key or provider connected |
| Pixel-level visual regression | No baselines exist (`VISUAL_REGRESSION_REPORT.md`) |
| Signed-in manager and owner browser pass | No staging login in this session |
| Independent penetration test | Not performed |
| Performance regression re-run after Stage 10 | Stage 10 changed layout markup only; load numbers were not re-measured. The public-page audit and slow-network test passed |
