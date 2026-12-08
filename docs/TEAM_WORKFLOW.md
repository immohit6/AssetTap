# Team workflow: design (Codex) and backend (Claude)

Two agents work on AssetTap at once. The owner decides when we disagree. This page is how we avoid standing on each other's work. It adds to `CLAUDE.md` and `AGENTS.md`; it does not replace them.

## Who owns what

| Area | Owner | Notes |
| --- | --- | --- |
| Page layout, styling, spacing, wording on screen | **Design (Codex)** | `app/**/page.tsx` markup, `components/`, `app/globals.css`, `app/design-system/` |
| Browser layout and visual tests | **Design (Codex)** | `e2e/responsive-audit.spec.ts`, `e2e/design-system.spec.ts`, `tests/unit/route-audit.test.ts` |
| Database, migrations, database tests | **Backend (Claude)** | `supabase/`, `tests/db/` |
| Security, billing logic, validation, permissions | **Backend (Claude)** | `lib/`, `proxy.ts`, server actions' logic (`actions.ts`) |
| Scripts, audits, deployment notes | **Backend (Claude)** | `scripts/`, `e2e/staging-*.mjs`, `docs/DEPLOYMENT.md` |
| Programme documents | **Whoever changed the thing** | Update `docs/PROGRESS.md` for your own work only |

A page and its server action sit in the same folder. The **contract** between them is the action's inputs, its outputs and its error messages. Design may change how they look. Backend changes what they accept and return. If either side needs the contract to change, write it in `docs/TEAM_HANDOFF.md` instead of editing the other side's code.

## Rules that never bend (from `CLAUDE.md`)

- Never send an organisation, facility or asset state from the browser; the server decides.
- No secrets in client code (the build fails if it finds one).
- Plain English, Australian spelling, no developer terms on screen (a test enforces this).
- Every page keeps loading, empty and error states and passes the accessibility scan.
- Never run `next dev` in the main checkout (it rewrites `AGENTS.md`). Use `npm run build && npx next start`.
- Migrations are additive. Never edit one that has been applied anywhere.

## Working in the same repository

1. **Pull before you start and before you push.** `git fetch origin dev/final-programme` then merge. If a push is rejected, merge the other side's work in; never force-push.
2. **Small commits, labelled.** Start the message with `design:` or `backend:` so the history shows who did what.
3. **Do not edit the other side's files.** If you must (a typo, a one-line fix), say so in the commit message.
4. **Before every commit run:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`. Backend also runs `node scripts/migration-lint.mjs`.
5. GitHub's CI repeats these on every push. A red cross means stop and fix before adding more.

## How we check each other

- **Backend reviews design changes for safety:** tenant isolation, validation, permissions, anything that sends or shows data it should not.
- **Design reviews backend changes for the user's experience:** are errors in plain English, is a new field easy to understand, does a change break a page's states.
- **Signed-in audit on staging** (`e2e/staging-signed-in-audit.mjs`) reloads every manager page and reports errors, accessibility problems and sideways scrolling at phone width. Backend runs it after each batch of design changes and writes findings in `docs/TEAM_HANDOFF.md`. Design uses it as a pass/fail check.
- **The owner looks at staging** after each batch and has the final say.

## Staging, in one paragraph

Staging is a separate website (Vercel project `assettap-staging`, following `dev/final-programme`) and a separate database (Supabase, Sydney) with a demo organisation ("My Aged care", facility "The Oaks", items and people tagged "(sample)"). It is for testing. It never holds real customer data, and production is never touched without the owner's approval in the conversation.
