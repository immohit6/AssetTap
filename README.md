# AssetTap

**Scan. Collect. Return.** AssetTap tracks who has which piece of shared equipment (phones, radios, keys, tablets) on every shift. First market: Australian residential aged care. This repository holds the working MVP now being upgraded into a commercial platform. Start with [`CLAUDE.md`](CLAUDE.md), then [`docs/PROGRESS.md`](docs/PROGRESS.md) (status), [`docs/MASTER_ROADMAP.md`](docs/MASTER_ROADMAP.md) (plan), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (how it works), [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) (environments and recovery). The original pilot spec and build log ([`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md), [`docs/BUILD_LOG.md`](docs/BUILD_LOG.md)) are historical.

- **Managers** have real accounts (email + password): live board, assets, QR labels, staff PINs, history/CSV, shared tablets.
- **Staff** have no account. They scan a QR label (or use the shared tablet) and sign in with their Employee ID plus their own 6-digit PIN, which they choose with a one-time setup code from a manager.

## Local setup

Requirements: Node 22.12+ and npm.

```bash
npm ci
cp .env.example .env.local   # then fill it in (see below)
npm run dev                  # http://localhost:3000
```

The landing page, tests, lint and build work **without** any Supabase project. Logging in and the staff screens need one.

### Create a free Supabase project (Sydney region)

1. Sign in at <https://supabase.com> and click **New project**.
2. Choose an organisation, name it (e.g. `assettap-pilot`), set a strong database password, and pick **Region: Oceania (Sydney) / `ap-southeast-2`**. The free plan is enough.
3. In **Project Settings > API**, copy the **Project URL**, the **anon public** key and the **service_role** key into `.env.local`.
4. Generate the PIN pepper and put it in `.env.local` as `PIN_PEPPER`:
   ```bash
   openssl rand -hex 32
   ```
   Keep it secret and backed up. Changing it invalidates every staff PIN.
5. Set `APP_URL=http://localhost:3000` for local use.
6. In **Authentication > Providers > Email** you may turn off "Confirm email" for local testing; otherwise sign-ups must click the emailed link.

### Apply the database migrations

Either use the Supabase CLI:

```bash
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
npx supabase db push
```

or open **SQL Editor** in the dashboard and run, in order, every file in `supabase/migrations/`.

`supabase/seed.sql` is **local-development only** (fictional "Wattle House" data, a known demo login and a known dev pepper). It **refuses to run** unless you opt in and the database holds no real organisations: run it with `PGOPTIONS="-c assettap.allow_seed=yes"` (or `set assettap.allow_seed = 'yes'` first). Never run it on a real project.

### Environment variables

| Name | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | public | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Anon key (RLS protects data) |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | Bypasses RLS; used only to call the staff-action SQL functions |
| `PIN_PEPPER` | **server only** | HMAC secret for PINs, 16+ chars (use 32+ random) |
| `APP_URL` | server | Base URL in QR labels and kiosk links, no trailing slash |

`npm run check:secrets` (also run by `npm run lint` and before every `npm run build`) fails if a server-only secret is referenced from client code or exposed with a `NEXT_PUBLIC_` prefix.

## Tests and checks

```bash
npm run lint        # ESLint + server-secret check
npm run typecheck   # tsc --noEmit
npm test            # Vitest: unit tests + SQL migrations/RLS on PGlite (no Docker)
npm run build       # production build
```

`npm test` applies the real migrations to an in-memory Postgres (PGlite) with Supabase-style roles, and checks RLS, privileges, concurrency, idempotency, rate limiting, append-only history and overdue logic.

PGlite is single-connection, so it cannot prove *parallel* behaviour. An extra suite runs the concurrency tests over many real connections. It is skipped unless you point it at a throw-away local Postgres 14+ that has the `pgcrypto` extension available:

```bash
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test
```

It creates and drops its own temporary database and creates the roles `anon`, `authenticated`, `service_role` if missing. Never point it at a shared or production server.

Browser and accessibility tests (Playwright + axe) run the real production build against a throw-away database on the same kind of local Postgres:

```bash
npm run build
npx playwright install chromium     # once
E2E_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm run test:e2e
```

They cover the staff QR flow, the shared tablet and the public pages at phone, tablet and desktop sizes. Manager pages need real Supabase sign-in and are not covered yet.

## How it fits together

- All staff actions call one `SECURITY DEFINER` function, `perform_asset_action`, granted only to `service_role` and called only from server code. In one transaction it does the rate-limit checks, resolves the person by Employee ID and checks their PIN, validates state, and writes custody, the event and the asset status.
- Managers use their own session; RLS limits every read to their organisation, and writes go through functions that re-check membership.
- PINs are hashed in Next.js with `HMAC-SHA256(PIN_PEPPER, org:employee-id:pin)`; the database never sees a PIN.

## Not included yet

Stripe, platform owner dashboard, notifications, custody transfers, multi-facility switching. Nothing is deployed. See the build log for the full list.
