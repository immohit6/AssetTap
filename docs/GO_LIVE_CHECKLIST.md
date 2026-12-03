# Go-live checklist (pilot)

Tick in order. Each "approval" line needs an explicit yes from the owner in the conversation. The detailed steps are in `docs/RUNBOOK_PRODUCTION_UPGRADE.md`.

## Owner prerequisites (nothing starts until these are done)
- [ ] Production Supabase project upgraded from the free plan (backups exist)
- [ ] Pilot facility chosen, contact person named, quiet time agreed
- [ ] Support email and phone decided (placeholders removed from the pilot guide)
- [ ] Contact email on the website is real
- [ ] Privacy and terms reviewed by a lawyer, or the pilot agreement says the drafts are interim and customers get written terms directly
- [ ] Decision on facility-manager second step (required or optional)
- [ ] Existing test user told in advance

## Before cutover (me)
- [ ] CI green on the exact commit to be merged
- [ ] Rehearsal passes against the current migration list (`node scripts/rehearse-upgrade.mjs`)
- [ ] Staging: attack test passes (`e2e/staging-isolation.mjs`)
- [ ] Safety snapshot of production taken and stored outside the repository
- [ ] Rollback understood: after the migrations, rolling the app back is NOT safe; fix forward

## Cutover (each is an approval)
- [ ] 1. Rotate PIN secret in Vercel (Production only); set job secret
- [ ] 2. Apply migrations in order, holding the second-step one for last; check after each
- [ ] 3. Merge to `main`; watch the Vercel build
- [ ] 4. Smoke test: home, login, owner enrols authenticator, issue setup code, staff collects and returns, Settings/Inspections/Facilities load, no new errors in logs
- [ ] 5. Apply the second-step database rule; log out and in again
- [ ] 6. Security and performance advisors; record results

## After
- [ ] Update `docs/PROGRESS.md` and `docs/DEPLOYMENT.md` with times and results
- [ ] First-day check-in with the pilot manager; again after one week
- [ ] Daily look at `/platform` and logs for the first week
- [ ] Decide on the scheduled job and alert emails once the email provider exists

## Stop and roll forward if
A migration fails, the smoke test fails, any staff cannot collect or return, or any data looks wrong. Do not continue; compare with the snapshot; fix with a new migration, never by editing an applied one.
