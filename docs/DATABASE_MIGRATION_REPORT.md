# Database migration report (10 Dec 2026)

Written from the repository, the staging database and the upgrade rehearsal. Production was not queried or changed.

| Item | Fact | Evidence |
| --- | --- | --- |
| Migration files in the repository | 89, applied in filename order | `ls supabase/migrations` |
| Production | 5 applied, **84 pending**. Free plan, no backups yet (I-01) | Production runbook; owner register I-08 |
| Staging | All 84 applied. Its history table has its own timestamps and names, so versions differ from the file names (known drift, see `docs/DEPLOYMENT.md`) | Supabase migration list, 10 Dec 2026 |
| Rehearsal | A real local Postgres started at production's 5-migration state with production-shaped data; all 79 pending migrations applied; **109 of 109 checks passed**; each migration under 200 ms; nothing lost or loosened | `node scripts/rehearse-upgrade.mjs`, run 10 Dec 2026 |
| Migration rules | Additive and forward-only; none edited after applying | `node scripts/migration-lint.mjs` passes |
| Audit remediation migrations (staging only) | `billing_hardening`, `org_delete_hardening`, `shift_integrity`, `legal_consent`, `legal_consent_grants`: billing locks and in-transaction version stamping; database-level customer-delete switch, file and account retirement queues; approved double-shift pairs; append-only legal acceptance record. Rehearsal on real Postgres: 116 passed, 0 failed. | `scripts/rehearse-upgrade.mjs` |
| Newest migrations | `shift_policy`, `catalogue_contract`, `staff_passkeys` (new tables, 20 functions, 4 triggers; one value added to the audit action list), `upgrade_prompts` (1 table, 4 functions; one more audit action; applied to staging 10 Dec 2026), `passkey_followups` (2 functions replaced; staging 10 Dec 2026) | Files `20270111000100`, `20270111000200`, `20270112000100`, `20270113000100`, `20270114000100` |
| Security after applying to staging | Advisor shows only expected notes for the new objects (row security on with no policy by design; three manager functions executable by signed-in users, each checks permission) | Supabase advisor, 10 Dec 2026 |
| Known effects at production upgrade | The one existing staff member needs a new setup code; names are removed from saved copies of old history responses (history is kept) | `docs/RUNBOOK_PRODUCTION_UPGRADE.md` |

## Order and conditions for production
1. Upgrade Supabase to a paid plan and take a backup (I-01, I-03).
2. Rehearse on a restored copy (playbook step 9).
3. Owner writes the approval sentence (playbook step 10).
4. Apply the 79 migrations in filename order (runbook), then rotate `PIN_PEPPER` (S-01).
5. Confirm the migration list equals the repository and the advisors are clean.

**Not proven:** behaviour on the real production project, the app running against the upgraded production copy, and restore time on the real plan. Lab results are not production capacity.
