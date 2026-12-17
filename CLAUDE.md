# CLAUDE.md: AssetTap permanent project instructions

Read this file first in every session, then `AGENTS.md` (the original agent rules; still in force and **not repeated here**), then `docs/PROGRESS.md` (what is done and what is next).

If two documents conflict, this order wins: the owner's latest instruction in the session, then this file, then `AGENTS.md`, then `docs/DECISION_LOG.md`, then everything else. `docs/PRODUCT_SPEC.md` and `docs/BUILD_LOG.md` are **historical** (the pilot MVP); do not treat them as current requirements.

## What AssetTap is

B2B SaaS that tracks who has which piece of shared workplace equipment (phones, radios, keys, tablets) across shifts. First market: Australian residential aged care. Tagline: *Scan. Collect. Return.* Staff have no accounts: they scan a QR label (or use a shared kiosk tablet) and sign in with their own details. Managers have real Supabase Auth accounts. No resident information is ever stored.

## Where things are

| Need | Location |
| --- | --- |
| Current architecture (verified against code) | `docs/ARCHITECTURE.md` |
| Development plan, phases, dependencies | `docs/MASTER_ROADMAP.md` |
| Done / next / blockers | `docs/PROGRESS.md` |
| Why decisions were made (incl. reversals) | `docs/DECISION_LOG.md` |
| Test baseline and commercial-readiness checklist | `docs/RELEASE_READINESS.md` |
| Environments, deploy, migrate, backup, recover | `docs/DEPLOYMENT.md` |
| Security policy and controls summary | `SECURITY.md`, `docs/COMMERCIAL_READINESS.md` |
| Database | `supabase/migrations/*.sql` (applied in filename order) |
| Who owns what (design agent vs backend agent), hand-off board | `docs/TEAM_WORKFLOW.md`, `docs/TEAM_HANDOFF.md` |

## Commands (all must pass before a milestone is committed)

```bash
npm ci
npm run lint          # ESLint + server-secret scan
npm run typecheck     # tsc --noEmit (strict)
npm test              # Vitest: unit + SQL on PGlite
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test   # adds real-Postgres concurrency suite
npm run build         # also runs the secret scan (prebuild)
node scripts/migration-lint.mjs   # migrations additive, none edited
E2E_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm run test:e2e   # browser + accessibility (needs a build first)
```

**Do not run `next dev` in the main checkout.** Next 16 appends a block of agent rules to `AGENTS.md` on startup. Use `npm run build && npx next start`, or run `next dev` inside a throwaway worktree; if `AGENTS.md` shows as modified, `git checkout -- AGENTS.md` before committing. Also stop any old `next start` (`pkill -f next-server`) before rebuilding, or the old server keeps the port and serves stale files.

Real Postgres for the concurrency suite: a throw-away local server (Postgres 14+ with `pgcrypto`). It creates and drops its own database. Never point `TEST_DATABASE_URL` at a shared or production server. CI runs it against a `postgres:16` service.

Node >= 22.12. TypeScript is pinned to 5.9.x on purpose (7.x is a rewrite; Dependabot PR fails CI). `@types/node` stays on the 22 line to match the runtime.

## Non-negotiable rules

1. **Never** commit secrets. `SUPABASE_SERVICE_ROLE_KEY` and `PIN_PEPPER` are server-only; the build fails if client code references them. Do not paste real keys into chat, logs, tests or docs.
2. **Never** weaken tenant isolation. Every table has RLS; app roles have no direct write access; all writes go through `SECURITY DEFINER` functions that re-check membership. Never trust an `org_id`, `facility_id` or asset state from the browser.
3. **Append-only history.** `asset_events` and `audit_log` cannot be updated or deleted by any role (privileges + triggers). Any new ledger table follows the same pattern.
4. **No destructive production migrations.** Migrations are additive and forward-only. Never edit a migration that has been applied anywhere; add a new one. Never run `supabase/seed.sql` against a real project.
5. Staff action integrity: one transaction, idempotent (key), race-safe (row lock + unique index), rate limited, audited. Returns must always work, with one owner-ordered exception (12 Dec 2026, D-095): once an organisation's subscription has ended (cancelled) or the organisation is suspended, equipment can no longer be collected at once, and can no longer be returned after a 7 day wind-down, until the subscription is active again. A late payment (past due) never stops either.
6. Do not merge to `main`, deploy to production, enable live Stripe, spend money, or change access controls without the owner's explicit approval in the current conversation. Merging a PR the owner has asked for is approved for that PR only.
7. Never fabricate test results. Report real command output. If something cannot run (no credentials, network blocked), say so.
8. Preserve existing working behaviour. Add tests with every feature. Keep TypeScript strict. Avoid new dependencies unless clearly justified (record in `docs/DECISION_LOG.md`).
9. Plain English for the owner (non-technical). Explain what was done, what was verified, what was not, and what is needed from them.

## Working conventions

- Branches: `dev/<topic>` for programme work, `feat/*`, `fix/*`, `perf/*`. Commit completed milestones separately with a clear message. The harness requires the attribution trailer lines it provides on commits and PRs.
- Database: write the migration, add PGlite tests in `tests/db/` (the real migrations run against emulated Supabase roles), add real-Postgres tests when concurrency matters, then apply to hosted projects only after tests pass. Manager functions: `security definer`, `set search_path`, call `_require_member`, write an audit entry. Staff-facing functions: `service_role` only.
- Hosted-database changes: staging first (once it exists), then production with the owner's approval. Production migrations have so far been applied through the Supabase API (see `docs/DEPLOYMENT.md` for the history-drift note).
- Server code: wrap per-request lookups in React `cache`, run independent queries in parallel, validate every input with zod, return friendly errors (never raw database errors), log with `lib/log.ts` (no PINs, tokens, hashes, names).
- UI: mobile-first, accessible (labels, focus, keyboard), plain language, loading/empty/error states. A staff collect or return must stay under ten seconds.
- Time: store UTC `timestamptz`; display in the facility time zone; shift and daylight-saving logic needs explicit tests.
- Docs: update `docs/PROGRESS.md` and `docs/MASTER_ROADMAP.md` at the end of every milestone; add a `docs/DECISION_LOG.md` entry for any significant decision or reversal.

## Environment facts (verified 2 Dec 2026; keep current in `docs/DEPLOYMENT.md`)

- Production app: Vercel project serving `https://assettap.vercel.app` (function region `syd1`, set in `vercel.json`), deployed from `main`.
- Production database: Supabase project `assettap-prod`, Sydney (ap-southeast-2), Postgres 17.
- A separate Supabase project in Tokyo ("ASSET TAP") exists as an old test project and is not for real data. There is **no staging environment yet** (Phase 1 task).
- The sandbox this agent runs in has a restrictive network allow-list; a host that is blocked needs the owner's approval to add. Supabase and Vercel are reachable through their own tools or the allow-list; do not route around blocks.
- The production `PIN_PEPPER` was generated in a chat session and must be rotated before real customers (tracked in `docs/PROGRESS.md`).
