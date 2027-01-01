# Disaster recovery plan

Targets set by the owner: **RPO (most data we may lose) 1 hour; RTO (longest we may be down) 4 hours.**

## Honest position today

| Target | Status | Why |
| --- | --- | --- |
| RTO 4 h | **Plausible, rehearsed in part** | A restore of a production-shaped database took 2.2 s locally (dump 2 MB). Real recovery time is dominated by people: finding the right backup, creating a project, pointing the app at it, checking. A written order of work is below |
| RPO 1 h | **Not met by default** | Supabase daily backups lose up to 24 hours. Point-in-time recovery (PITR) is a paid add-on and is needed to reach 1 hour. Owner decision |
| Backups exist and are readable | **Unverified by this programme** | Backup status cannot be read from the app. Check Supabase, Database, Backups |

**Until PITR is enabled, state RPO as "up to 24 hours" to any customer.**

## What a real disaster looks like

| Scenario | First move |
| --- | --- |
| Bad migration or data corruption | Switch on Maintenance mode (Emergency page). Restore to a new project from the last good backup or PITR time; do not restore over the live one |
| Database project lost or paused | Create a new Supabase project in Sydney, restore, update the Vercel environment variables |
| Vercel outage | Staff scanning stops with the site. Wait, or redeploy the same commit to a new Vercel project |
| Leaked key | Rotate it (Supabase and Vercel settings), then follow the incident runbook |
| Region outage | Same as lost project; Sydney is the only region in use |

## Recovery order of work (target well inside 4 hours)

1. Decide and note the time. Switch on Maintenance mode if the app is still reachable.
2. Pick the restore point (latest good backup or PITR time just before the damage).
3. Restore into a **new** Supabase project, never over the damaged one.
4. Run `node scripts/migration-lint.mjs` and apply any migrations newer than the backup, in filename order.
5. Check: row counts, the newest ledger entries, the protections (see rehearsal checks below).
6. Point Vercel at the new project (URL, anon key, service key) and redeploy.
7. Sign in as owner, open System health, then switch Maintenance mode off.
8. Tell affected customers what happened and what was lost, in plain words (see incident runbook).
9. Record the timeline and write a short review.

Secrets are not in the database dump. Keep them in your password manager and the Vercel environment, never in the repository.

## Restore rehearsal (repeatable, isolated)

`scripts/restore-rehearsal.mjs` builds a throwaway local database from every migration, loads fictional production-shaped data, takes a backup, restores it into a brand-new database, and proves the copy is the same. It never touches staging or production.

Measured 8 Dec 2026, local container (20 organisations, 100 facilities, 800 assets, 12,000 ledger events, 2,400 audit rows):

| Step | Result |
| --- | --- |
| Backup (pg_dump) | 343 ms, 2.0 MB |
| Restore (pg_restore) | 2.2 s |
| Row counts and content fingerprints of the ledger and assets | Identical |
| Append-only triggers present after restore | Yes |
| Restored ledger refuses edits | Yes |
| Row security on every public table | Yes |
| Anonymous visitors can run no function | Yes |

Limits: small data, a local machine, no Supabase-specific pieces (auth service, storage files). **Evidence photos in Supabase Storage are not in a database dump** and need their own backup decision. Not rehearsed: a real Supabase project restore. Do that once on a spare project before the first customer.

## Owner decisions

1. Enable PITR (paid) or accept "up to 24 hours" in writing.
2. Decide a backup for stored photos.
3. Do one real restore on a spare Supabase project and record the time.
