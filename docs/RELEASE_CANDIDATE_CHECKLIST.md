# Release candidate checklist

Release candidate: branch `dev/final-programme`, draft PR #30 (stack #16 to #30). **Identifier to be recorded at the Stage 11 checkpoint commit (see `docs/FINAL_DEVELOPMENT_REPORT.md`).** Tag it `rc-1` only when you approve step 1 of the playbook. Nothing has been merged to `main`.

## Reproducible build
```bash
git checkout <sha>
npm ci
npm run lint && npm run typecheck
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test
npm run build
node scripts/migration-lint.mjs
E2E_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm run test:e2e
```
Node 22.12 or newer. Results of the last full run are in `docs/FINAL_TEST_RESULTS.md`.

## Checklist (tick only with evidence)
| Item | State |
| --- | --- |
| Typecheck, lint, build, unit and database tests, browser tests pass on the identified SHA | See FINAL_TEST_RESULTS |
| No migration edited after being applied; migration lint passes | See FINAL_TEST_RESULTS |
| Upgrade rehearsal from the production state passes | See FINAL_TEST_RESULTS |
| Dependency scan: 0 production vulnerabilities | See FINAL_TEST_RESULTS |
| Secret scan clean (build fails on a server secret in client code) | Part of build |
| Staging database matches the repository's migrations up to Stage 9 | Applied by hand through the Supabase tool; see note below |
| No open critical or high internal finding | Yes (see CYBERSECURITY_REPORT) |
| Independent security test | **Not done** |
| Physical device tests | **Awaiting owner** |
| Human usability tests | **Pending** |
| Real Stripe test-mode run | **Not done** |
| Real e-mail delivery | **Not done** |
| Firefox and WebKit runs | **Not run in this environment** |
| Production untouched | Yes |

Staging note: migration 20270110000100 was first applied with a stray placeholder statement and then re-applied (disclosed in the Decision Log); the stored migration history on staging therefore has one extra harmless entry.

## Development freeze
After Stage 11, only verified defects, security issues, failed acceptance criteria or approved launch blockers may change the code.
