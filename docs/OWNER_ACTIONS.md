# Owner actions

> **8 Dec 2026: superseded by `docs/FINAL_OWNER_ACTIONS.md`.** This file is kept as history.


One list of everything only you can do. Updated 6 Dec 2026. Claude never asks for card numbers or API secrets in chat; where a secret is needed it goes straight into the provider's dashboard.

## Decisions (no cost)

**Answered 6 Dec 2026:** D2 yes (integration branch `integration/rc1`), D3 `/platform`, D4 yes (random-phone rule confirmed), billing gaps in scope. Still open: D1, D5 (Smart Exit meaning), D6, D7, D8.

| # | Decision | Needed for |
| --- | --- | --- |
| D1 | Approve the upgrade of staging-proven migrations to production (35 pending, see `PRODUCTION_RELEASE_PLAN.md`) | Gate 2 |
| D2 | Approve a temporary integration branch for the website + app | Gate 2 |
| D3 | Which platform admin console survives: `/platform` (recommended) or the website's `/admin` | Integration |
| D4 | Confirm the random-phone rule: people **acting up** (e.g. a PCA acting as Team Leader) get no random phone for that period; an RN covering a PCA shift does | Pilot rules |
| D5 | Smart Exit: confirm what it should mean | Wording |
| D6 | Approve final prices, GST treatment and customer consent wording | Gate 3 |
| D7 | Platform Owner phone configuration (currently none) | Operations |
| D8 | Kiosk allowance per plan | Plans |

## Accounts and paid services (each needs your say-so before anything is bought)

| # | Action | Where | Notes |
| --- | --- | --- | --- |
| P1 | Upgrade production Supabase from the free plan (backups, point-in-time recovery) | Supabase dashboard | Then ask Claude to run a restore drill |
| P2 | Supabase Auth: Site URL, redirect URLs, "Confirm email" on, leaked-password protection on, MFA, custom SMTP | Supabase dashboard | Not inspected by Claude; tell Claude when done |
| P3 | Choose a transactional email provider and give its credentials **only** to Vercel/Supabase settings | Provider + Vercel | Needed: DNS records (SPF/DKIM) on your domain |
| P4 | Vercel plan suitable for commercial use, production domain, environment variables per environment, cron | Vercel dashboard | The scheduler runs once a day today; Hobby cannot run more often. Do not promise prompt alerts |
| P5 | Stripe **test** account; add `STRIPE_WEBHOOK_SECRET` in Vercel; point webhook at `/api/stripe/webhook` | Stripe + Vercel | Leave `STRIPE_ALLOW_LIVE` unset |
| P6 | GitHub: protect `main` (required check `checks`, PR review), enable secret scanning and Dependabot alerts | GitHub settings | |
| P7 | Error and uptime monitoring | Provider of your choice | |
| P8 | Engage an independent security reviewer | You | Before public launch |
| P9 | Engage an Australian lawyer for the drafts | You | |

## Credentials

| # | Action | When |
| --- | --- | --- |
| C1 | Rotate production `PIN_PEPPER` (set a new value in Vercel, redeploy, re-issue the single test staff member's credential) | Before any real customer, with approval |
| C2 | Rotate any other secret that has ever appeared in chat | Same |

Staging has an unrelated old Tokyo test project ("ASSET TAP") that is not for real data; consider deleting it.
