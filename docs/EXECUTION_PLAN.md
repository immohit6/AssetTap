# Execution plan for the owner's remaining-work checklist (3 Dec 2026)

This maps every item on the owner's checklist to where it really stands, what is needed to finish it, and the order I will work in.
It was checked against the repository, the staging database and GitHub on 3 Dec 2026.

**Codes.** **A** = I can build and fully verify it myself now. **B** = I can build and test it offline now; the last step needs staging access, an account or a decision. **C** = blocked until you decide or supply something. **D** = changes production or shared systems, so it needs your explicit approval in the conversation first (CLAUDE.md rule 6).

## Phase 2: Security and reliability

| Item | State today | Code | What finishes it |
| --- | --- | --- | --- |
| Production secret rotation | Not done. `people.pepper_version` exists, so rotation can be gradual. | D | Your approval, then: new `PIN_PEPPER` in Vercel, redeploy, issue new setup codes. I will write the exact runbook and a pepper generator. |
| Manager multi-factor authentication | **Built and proven on staging** (migration 20261215000100, app `/mfa`). Required for owners/admins; enforced in the app and the database. | B | Remaining: recovery codes (self-service), facility-manager enforcement decision (D-035), apply to production after the app deploy. |
| Password recovery | Not built. | B | I build the flow. Reliable sending needs the email provider (below). |
| Manager invitations | Not built. | B | Same: flow built now, email delivery needs the provider. |
| Independent security audit | Internal reviews done. No outside audit. | C | A third-party audit is your purchase. I can run a fresh-eyes internal review (no shared context) as the Phase 8 gate and say plainly it is not independent in the commercial sense. |

## Phase 3: Advanced features

| Item | State today | Code | What finishes it |
| --- | --- | --- | --- |
| Connect transactional email provider | Sender interface and queue built; no provider. | C | You choose the provider and give me a sending domain. |
| Schedule automatic notifications | **Built.** Daily schedule in `vercel.json`; route accepts Vercel's GET call; also runs the automatic-missing step. Not live until deployed. | B | Your decision: daily only (free plan) or faster (paid plan); set `CRON_SECRET` in Vercel. |
| Multi-facility switching | **Built** (migration 20261213000100, repository only). Pages filter by facility, switcher, Facilities page, staff assignment. Not browser-tested; no organisation-wide dashboard or equipment moves between facilities yet (M4.2, M4.3). | A | Browser test comes with authenticated manager testing. |
| Equipment condition photos | Not built. | C | Your photo policy (O-11): allowed or not, retention, who can view. |
| Automatic missing-equipment escalation | **Built** (migration 20261214000100, repository only); runs from the job route once that is scheduled. | A | Schedule the job (next item). |

## Phase 4: Design and user experience

| Item | State today | Code | What finishes it |
| --- | --- | --- | --- |
| Complete manager dashboard redesign | Design system exists; board is functional, not redesigned. | A | Redesign on the design system; browser-tested. |
| Consistent marketing and application branding | Marketing site is PR #9 (open, unmerged); app uses its own colours. | B | Align tokens now; fully visible only once PR #9 is merged (your decision). |
| Authenticated manager browser testing | **Done on staging for the owner role, desktop size** (11 pages, add/record inspection, add/switch facility). Script: `e2e/staging-manager.mjs`. | B | Remaining: role-limited managers, phone/tablet sizes, run in CI against a deployed staging site. |
| Complete application accessibility audit | Staff, kiosk, public and (owner view, desktop) manager pages are axe-tested with no violations. | B | Remaining: phone/tablet sizes, keyboard-only walkthrough, manual screen-reader pass. |

## Phase 5: Commercial billing

| Item | State today | Code | What finishes it |
| --- | --- | --- | --- |
| Stripe test-mode integration, monthly and annual plans, checkout, billing portal | Architecture documented only. | C | Needs your Stripe **test** account key (I will ask through the secure form) and your decision on prices, limits and GST. Code and tests against a fake Stripe can be written without them. |
| Server-side subscription limits | Not built. | A | Plans table and server-side limit checks, using placeholder limits you can change. Staff collect/return is never blocked by billing. |
| Stripe webhook security | Not built. | A | Signature check, replay protection and idempotent handling, tested offline with Stripe's published signing scheme. |
| Failed payment handling, cancellation and upgrades | Not built. | A | A subscription state machine with grace period and downgrade rules, tested offline. |
| Platform owner administration dashboard | Not built. | A | Separate operator role and page; needs a secure way to mark who is an operator (your decision). |

## Phase 6: Infrastructure and deployment

| Item | State today | Code | What finishes it |
| --- | --- | --- | --- |
| Vercel staging environment | Staging database exists; no staging site. | C | I have no Vercel access from here. You create the project or give me a way in. |
| Verify enhanced GitHub CI workflows | **Never run on the programme branch**: no pull request is open for it, so GitHub has not run them. | D | Needs a draft pull request (no merge). I will do that only if you say so. |
| Sentry error monitoring | Not set up. | C | A fresh Sentry handoff code. |
| Production backup and restore verification | Production is on the free plan: no usable backups. | C | Your plan upgrade. I can rehearse a restore on staging once I have a dump route. |
| Custom domain integration | Not set up. | C | You choose and buy the domain. |
| Apply remaining production migrations | Twenty-three pending (20261204 to 20261226). Rehearsed on a production-shaped throwaway database (44 checks) and applied on staging. Procedure: `docs/RUNBOOK_PRODUCTION_UPGRADE.md`. | D | Your explicit approval, together with the app deploy. |
| Merge commercial development branch | Not merged. | D | Your explicit approval. |
| Final production deployment | Not done. | D | Your explicit approval. |

## Phase 7: Launch assurance

| Item | State today | Code | What finishes it |
| --- | --- | --- | --- |
| Full end-to-end application testing | Staff/kiosk/public: 90 browser tests. Manager flows: none. | B | After authenticated manager testing exists. |
| Stripe payment testing | Not possible yet. | C | Needs the Stripe test account. |
| Multi-organisation security testing on staging | **Done** (170 checks, all passed; organisation A unchanged). Script `e2e/staging-isolation.mjs`. | A | Re-run after every production-affecting migration; add staff/tablet attacks once a staging service key is available. |
| Production load testing | Not done. | C | Needs a production-like environment and your approval to load it. I can write the test script. |
| Data retention and deletion controls review | **Review written** (`docs/DATA_RETENTION_REVIEW.md`); alert-queue purge built (migration 20261216). Seven gaps listed, none built on a guess. Draft privacy policy and terms in `docs/LEGAL_DRAFTS.md`. | A | Your decisions on retention periods, organisation offboarding and manager-email handling; a lawyer's review. |
| Customer onboarding workflow testing | Onboarding exists; untested end to end. | B | Follows authenticated testing. |
| Pilot customer bug fixes | No pilot yet. | C | Needs a pilot customer. |
| Final commercial release approval | n/a | C | Yours. |

## Order of work

1. Finish multi-facility switching (in progress).
2. Automatic missing-equipment escalation.
3. Schedule automatic notifications.
4. Authenticated manager browser testing on staging, then the manager accessibility audit.
5. Manager multi-factor authentication, password recovery, invitations.
6. Billing foundations that need no account: plans and limits, webhook security, subscription states, operator dashboard.
7. Dashboard redesign and branding alignment.
8. Multi-organisation security tests on staging; data retention review.
9. Runbooks for everything marked D, so each is a short, approved step when you say go.

Each step is committed separately. Nothing marked C or D moves without you.
