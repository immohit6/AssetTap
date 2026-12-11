# Production activation playbook

An ordered, owner-executable procedure to go from the release candidate to a controlled customer pilot. **Nothing here has been done.** Claude must not perform any step marked OWNER, and may perform steps marked CLAUDE only after the owner's explicit approval in that conversation. Never skip a stop point. Item IDs refer to `docs/FINAL_OWNER_ACTIONS.md`.

Legend: **Who** OWNER (you), CLAUDE (with your approval), BOTH.

| # | Step | Who | Depends on | How to verify (command or check) | Stop if |
| --- | --- | --- | --- | --- | --- |
| 1 | **Identify the release candidate.** Note the branch and commit in `docs/RELEASE_CANDIDATE_CHECKLIST.md` and tag it (`git tag rc-1 <sha>`) | BOTH | Stage 11 complete | `git rev-parse rc-1` equals the checklist SHA; CI green on that SHA | CI red or SHA differs |
| 2 | **Final owner decisions:** B-01 prices, B-02 setup fees, B-03/04 legal wording, B-05 support, B-07 pilot criteria | OWNER | none | Decisions written in `docs/DECISION_LOG.md` | Any undecided |
| 3 | **Subscriptions and services:** I-01 Supabase Pro, I-02 PITR, I-05 Vercel plan, I-07 domain, M-05 e-mail provider, I-10 uptime, I-11 error tracking | OWNER | 2 | Each dashboard shows the plan; costs recorded | You are unhappy with a cost |
| 4 | **Configure providers:** DNS (M-06 SPF, DKIM, DMARC), Supabase Auth settings (M-08), leaked-password protection (S-02), GitHub protection (S-03), Stripe **test** keys (M-01) | OWNER (keys only in dashboards or the secure form) | 3 | Provider dashboards show verified domain; branch protection on | Any secret appears in chat |
| 5 | **Staging integration verification:** staging on the release candidate; run the real e-mail and Stripe **test-mode** journey (T-05) and the signed-in staging pass (T-03) | BOTH | 4, I-06 | `e2e/staging-*.mjs` pass; `/platform/billing-health` shows no differences; confirmation e-mail arrives | Any failure: fix, return to 1 |
| 6 | **Physical device and usability acceptance:** T-01 checklist and T-02 scorecard | OWNER | 5 | Signed checklist; scorecard meets targets or each miss has an agreed decision | A ★ safety row fails |
| 7 | **Independent security acceptance:** S-05 report received, high findings closed and re-tested | OWNER | 5 | Written report on file; zero open high | Open high finding |
| 8 | **Production backup:** take a manual backup of `assettap-prod`; confirm PITR window; do one restore drill (I-03) | OWNER | 3 | Backup listed; drill time recorded | Drill fails |
| 9 | **Migration rehearsal and approval:** rehearse on a restored copy of production | CLAUDE | 8 | `node scripts/rehearse-upgrade.mjs` passes; `node scripts/migration-lint.mjs` passes; Supabase advisors on the copy show no errors | Any failure |
| 10 | **Production deployment authorisation:** write "I approve applying migrations and deploying release candidate rc-1 to production" in the conversation | OWNER | 1 to 9 | The sentence exists | You are not sure |
| 11 | **Approved migration sequence:** apply the pending migrations in filename order following `RUNBOOK_PRODUCTION_UPGRADE.md`; rotate `PIN_PEPPER` (S-01) at the planned point | CLAUDE | 10 | `list_migrations` equals the repository list; advisors clean; the privilege test queries pass (see runbook) | Any step errors: stop, do not continue, go to step 17 |
| 12 | **Application deployment:** set Vercel Production Branch to the release branch; deploy | OWNER | 11 | Deployment green; `curl -sI https://<domain>/` returns 200 with security headers | Build fails |
| 13 | **Production environment verification:** env vars present, region `syd1`, `STRIPE_ALLOW_LIVE` still unset | BOTH | 12 | `/platform/health` all "OK" or "Not configured" for items you have not connected | A critical item |
| 14 | **Payment and notification verification:** (test mode first) then, only with your approval, live Stripe activation (M-02): one small real payment and refund; one real e-mail | OWNER | 13, M-02 | Payment appears in Stripe and `/platform/billing-health`; e-mail received | Any mismatch |
| 15 | **Post-deployment smoke tests:** staff collect and return with a test item; manager login; owner login; pricing page; checkout in test mode; emergency control switch on and off with a test reason | BOTH | 13 | Each works; audit history shows the emergency entries | Any failure |
| 16 | **Monitoring verification:** trigger a test alert from the uptime service; confirm an error appears in error tracking; check `/platform/jobs` after the first daily run | OWNER | 3 | Alerts reach your phone | No alert arrives |
| 17 | **Rollback criteria and procedure** (see below) | BOTH | none | Rehearsed in step 8 | n/a |
| 18 | **Controlled customer onboarding:** one customer at a time, using `CUSTOMER_ONBOARDING_GUIDE.md`; fictional data first if they want to practise | OWNER | 15, 16 | Customer completes first collect and return | Any safety issue |
| 19 | **Initial pilot review** after 2 weeks and 4 weeks against the acceptance criteria | OWNER | 18 | Criteria met or recorded misses | Criteria missed |

## Added 10 Dec 2026
- **Migrations pending in production:** 78 of 83 (the complete-offboarding migration `20270115000100_org_offboarding_complete.sql` is the last). Rehearsal passes (109 checks). Staging has them all.
- **Staff passkeys stay off at launch.** Do not set `STAFF_PASSKEYS_ENABLED` in production until the owner has decided S-09 and real phones have passed T-06. Applying the migration alone changes nothing visible.
- **Before step 14 (live payments):** legal text approved and published (L-01), GST and invoice settings in Stripe done (L-03, L-04), the terms checkbox working (L-06). Australian checklist: `docs/AUSTRALIAN_COMPLIANCE.md`.

## Rollback
**Criteria:** a failed migration step; staff cannot collect or return; any cross-customer data exposure; payments taken wrongly; sustained errors after deploy.
**Immediately:** switch on Maintenance mode (Emergency page) if the app is reachable; staff returns keep working.
**Application only:** redeploy the previous Vercel deployment (Vercel dashboard, Deployments, Promote). Migrations are additive and forward-only, so the old application normally still works with the new database.
**Database:** do not edit applied migrations. For corruption, restore to a **new** project from the pre-migration backup (`DISASTER_RECOVERY_PLAN.md`), re-point the app, then correct forward with a new migration.
**Payments:** disable the webhook in Stripe, switch live keys off, refund affected payments from the Stripe dashboard.
**Then:** follow `INCIDENT_RESPONSE_RUNBOOK.md`; tell affected customers plainly.

## What Claude cannot safely do alone
Buy or activate any service; hold or enter secrets; approve prices, GST or legal text; run on production without your sentence in step 10; choose a pen tester; run tests on physical devices or with human participants; make the call to switch live Stripe on.
- **Upgrade charging (D-091):** in-app upgrades are now charged immediately and refused if the card fails. Before live payments: Codex has shipped the change-page copy ("Pay $X today"), the end-to-end upgrade has been run through the app on staging, and the 3D Secure decision (U-01 in the owner register) is made.
