# AssetTap — agent instructions

Read docs/PRODUCT_SPEC.md before implementation. AssetTap is a mobile-first B2B SaaS for shift-based shared equipment custody, initially Australian aged care. Build a production-oriented application, not a static mock-up. Work in reviewable increments; do not overwrite unrelated files. Record decisions and blockers in docs/BUILD_LOG.md. Use fictional seed data only. Never expose credentials, real staff or resident data. Do not deploy publicly, enable live billing, purchase services, or make irreversible changes without owner approval.

Use Next.js App Router, TypeScript strict mode, PostgreSQL/Supabase, Supabase Auth, and Stripe test mode. Verify compatible supported versions before installing; pin dependencies and commit the lockfile. Use server-side authorization and tenant isolation with RLS. Service-role keys are server-only. All asset mutations must be validated, atomic, idempotent, and audited. Never trust client-supplied organization IDs or asset state. No fake security, placeholder checkout logic, or success claims without tests. Use accessible mobile-first UI, plain language, keyboard navigation, and meaningful loading, error and empty states.

For each increment run lint, typecheck, unit/integration tests and relevant browser tests. Report commands and actual outcomes, including anything blocked. Keep a README, .env.example with placeholders only, migrations, seed scripts, and deployment instructions. A feature is not production-ready simply because the UI renders.

Team split (design agent and backend agent work in this repository at the same time): read `docs/TEAM_WORKFLOW.md` for who owns which files and how we hand work over, and `docs/TEAM_HANDOFF.md` for open requests between us.
