# Performance report (Stage 8), 8 December 2026

All numbers below were measured on one shared cloud container with Postgres, Node and the browser on the same machine. They are **laboratory numbers, not production numbers**: real traffic is spread over time, Vercel runs many copies of the app, and the real database is Supabase in Sydney. Nothing was run against staging or production. k6 is not installed here and cannot be installed, so the load tool is a small Node script using the `pg` driver already in the project (`scripts/load-test.mjs`, `scripts/http-load.mjs`, `scripts/lcp-check.mjs`). Rerun them yourself with the commands in each file.

## 1. Staff collect and return (the heart of the product)

Real migrations, real `perform_asset_action`, a pool of 20 database connections (like a pooled production database). Each "user" collects their own item, then returns it. Times are response times including waiting for a free connection. All users start in the same instant, which is much harsher than real life.

| Simultaneous users | Calls | Calls per second | p50 | p95 | p99 | Failed | Duplicate allocations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | 20 | 253 | 40 ms | 75 ms | 75 ms | 0% | 0 |
| 50 | 100 | 592 | 77 ms | 131 ms | 138 ms | 0% | 0 |
| 100 | 200 | 848 | 103 ms | 157 ms | 171 ms | 0% | 0 |
| 500 | 1,000 | 1,021 | 434 ms | 654 ms | 685 ms | 0% | 0 |
| 1,000 | 2,000 | 879 | 1,037 ms | 1,625 ms | 1,691 ms | 0% | 0 |

Contention: 1,000 users tried to collect the same item at the same moment: exactly 1 winner, 0 database errors, one holder and one event recorded.

**Against the targets:** p95 under 1 second holds up to 500 simultaneous users (654 ms). At 1,000 users arriving in the same instant it does not (1.6 s); the work is queueing for 20 connections, not failing. Failed requests under 0.1% and zero duplicate allocations hold at every level. A real facility has a few dozen people, so the realistic load is the first rows; the 1,000 row is a stress test, not a forecast.

## 2. Public pages (local `next start`, three requests per user)

| Page | 10 users p95 | 50 | 100 | 500 |
| --- | --- | --- | --- | --- |
| Home | 159 ms | 150 ms | 414 ms | 1,784 ms |
| Pricing | 67 ms | 89 ms | 148 ms | 886 ms |
| For managers | 21 ms | 54 ms | 129 ms | 664 ms |
| Login | 170 ms | 280 ms | 501 ms | 2,367 ms |

0% failed everywhere. One Node process handles roughly 700 to 1,000 page requests per second (login about 235, because it is not cached). Vercel adds copies as load grows, so 500 at once on a single process is the worst case, not the production expectation.

## 3. Largest Contentful Paint (lab, local, no network throttling)

Desktop 1440 px: 88 to 220 ms. Phone 390 px: 80 to 92 ms. Target 2.5 s. This is a best-case lab figure; a real phone on aged-care Wi-Fi will be slower. Field measurement needs the hosted site.

## 4. Existing protections reviewed

Idempotency key on every staff action (20 parallel retries give one event); row lock plus unique index prevents double allocation (`concurrency.pg.test.ts`, run in the standard suite against real Postgres); every foreign key has an index (test T-10); per-request lookups cached with React `cache`; independent queries run in parallel; spreadsheet imports capped at 1 MB; report ranges capped at 400 days; lists use limits.

## 5. Not measured

Handover, inspections, task and dashboard/report load (only collect and return were load tested); load through the web server and Supabase's REST layer together; the hosted site and real network; bundle-size budget (not enforced); caching layers; image optimisation (the app has almost no images); slow-network behaviour on a real phone; sustained load over hours; backup and restore under load.

## 6. Recommendations

1. Keep the Supabase database in Sydney, as now, and upgrade from the free plan before any customer: the free plan's connection limit is the first thing real load would hit.
2. Run the same two scripts against a hosted staging copy once it exists, from a machine in Australia, and keep the numbers.
3. Add handover, inspection and report scenarios if a customer has more than a few hundred items.

## Re-run, 8 Dec 2026 (current code against the old code, same machine)

Same script (`scripts/load-test.mjs`), same local real Postgres, pool of 20. The machine was slower than on the first run, so the old code was measured again on the same machine for a fair comparison.

| Simultaneous users | Old code (Stage 8 commit), same machine | Current code, run 1 | Current code, run 2 |
| --- | --- | --- | --- |
| 100 | not run | p95 283 ms (526 calls/s) | not run |
| 500 | p95 789 ms | p95 820 ms | p95 854 ms |
| 1,000 | p95 1,553 ms | p95 2,008 ms | p95 1,694 ms |

All checks passed every time: 0 failed requests, 0 duplicate allocations, and 1,000 users racing for one item still gives exactly one winner.

**Reading it honestly:** the current code is within about 5% of the old code at 500 users and within run-to-run noise at 1,000, so the later migrations did not slow the collect and return path in a way these tests can see. Today's machine is about 20% slower than on the first run, which is why the absolute numbers are higher than the table above. The conclusion is unchanged: under 1 second up to 500 simultaneous users, over 1 second when 1,000 arrive in the same instant, and that is queueing for connections, not failures. **Not measured:** staging or production hardware (no direct database connection from this sandbox; see I-09 in `FINAL_OWNER_ACTIONS.md`).
