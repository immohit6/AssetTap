# Final development report

**Status: DEVELOPMENT PARTIALLY COMPLETE, BLOCKERS REMAIN.** All planned engineering stages (0 to 11) have been carried out and tested to the extent this environment allows. Mandatory launch items remain that only the owner or an external party can do. Nothing is in production; production was never touched.

Branch `dev/final-programme` (draft PR #30, stacked on #16 to #29). The release-candidate commit is the one recorded by `git log -1` on that branch after the "Stage 11 complete" commit. Not tagged and not merged.

## Readiness (five separate classes, no combined percentage)

| Class | Rating | Evidence and reason |
| --- | --- | --- |
| 1. Engineering development complete | **Conditionally Ready** | Build, 1,575 database and unit tests, 199 browser tests, migrations, upgrade and restore rehearsals all pass (`FINAL_TEST_RESULTS.md`). Conditions: signed-in manager and owner screens were not browser-checked; 49 of 86 pages have no browser test; some Stage 10 polish items only partly done (`UX_AUDIT.md`); the 1,000-simultaneous-user target was not met in the lab |
| 2. Demonstration ready | **Conditionally Ready** | Fictional data, staging database has every migration to Stage 9. Conditions: the staging website still serves an old branch (I-06); you cannot yet log in to the owner portal (B-10); no signed-in demo run |
| 3. Hosted staging verified | **Not Ready** | The staging database was changed and its privileges checked, but no signed-in browser verification, no real e-mail, no Stripe test run on the hosted site |
| 4. Controlled customer pilot ready | **Not Ready** | Open: paid Supabase and backups (I-01 to I-03), `PIN_PEPPER` rotation (S-01), branch protection (S-03), e-mail provider (M-05), legal review (B-03/04), device and usability tests (T-01/02), approved prices (B-01), monitoring (I-10) |
| 5. Commercial production ready | **Not Ready** | All pilot items plus live Stripe (M-02), GST (M-03), independent penetration test (S-05), PITR for the 1-hour recovery target (I-02), firewall (I-12), capacity confirmation (I-09) |

## What was built across the programme
| Stage | Outcome |
| --- | --- |
| 0 to 1 | Audit; manager reports with presets, CSV and print; compact job pop-ups |
| 2 | Owner control: audit history with before/after values, per-customer feature overrides, kill switch that beats pilot plans, support notes, dashboard, pilot overview |
| 3 | Billing lifecycle documented and tested; read-only reconciliation against Stripe |
| 4 | Notification centre and bell; daily job isolated into steps with recorded runs |
| 5 | Website claims audit and guard test |
| 6 | Upgrade rehearsal; whole-database privilege audit |
| 7 | Cybersecurity review (ASVS Level 2 mapping), safe-redirect helper, 36 header checks |
| 8 | Load tests, performance report |
| 9 | System health, emergency controls, restore rehearsal, DR plan, incident runbook |
| 10 | Seven-group manager menu, design docs, six-width audit |
| 11 | Route audit, 24-hour simulation, failure tests, commercial consistency, launch register, playbook, pen-test handover |

## Defects and findings found in this final stage
Pricing page hardware wording contradiction (fixed, guarded); flat 20-link manager menu (regrouped); a public plan lists an unbuilt feature, correctly labelled "not yet available" (owner decision B-08); a test-only gap (no `auth.sessions` table in the test bootstrap) closed. No critical or high functional defect and no cross-tenant leak was found in tested scenarios.

## Targets and limits, stated plainly
- p95 under 1 s holds to 500 simultaneous users; at 1,000 in one instant it was 1.6 s (lab, one container).
- Recovery: RTO 4 h plausible; RPO 1 h **not met** without paid point-in-time recovery.
- Security: no critical or high finding open in the internally tested scope; independent testing not done; open mediums are owner items (S-1 leaked-password protection, S-4 firewall, S-7 PIN pepper, S-8 branch protection).
- Alerts are in-app only; no e-mail or SMS provider; the daily job runs once a day.

## Owner decisions and actions
All in `docs/FINAL_OWNER_ACTIONS.md` (one register). The ones that unblock the most: say "yes, add me" for portal access (B-10); change the staging Vercel branch (I-06); give a Stripe test key through the secure form (M-01); approve prices and GST (B-01 to B-03); choose an e-mail provider (M-05); upgrade Supabase (I-01 and I-02).

## Recommendations
1. Do B-10 and I-06 first, then let me run the signed-in staging pass (T-03): it is the biggest verification gap.
2. Enable Supabase Pro and PITR before any customer.
3. Run the device checklist and usability scorecard on a fictional facility with two real managers.
4. Book the independent test once staging is stable.
5. Freeze features; fix only what those tests find.

## Index of deliverables
`FINAL_FEATURE_MATRIX.md`, `REAL_WORLD_VALIDATION_REPORT.md`, `FINAL_TEST_RESULTS.md`, `PHYSICAL_DEVICE_TEST_CHECKLIST.md`, `HUMAN_USABILITY_TEST_PLAN.md`, `FINAL_OWNER_ACTIONS.md`, `PRODUCTION_ACTIVATION_PLAYBOOK.md`, `RELEASE_CANDIDATE_CHECKLIST.md`, `CUSTOMER_ONBOARDING_GUIDE.md`, `OWNER_OPERATING_GUIDE.md`, plus `ROUTE_AUDIT.md`, `PENTEST_HANDOVER.md`, `CYBERSECURITY_REPORT.md`, `PERFORMANCE_REPORT.md`, `SYSTEM_HEALTH_GUIDE.md`, `DISASTER_RECOVERY_PLAN.md`, `INCIDENT_RESPONSE_RUNBOOK.md`, `DESIGN_SYSTEM.md`, `UX_AUDIT.md`, `UI_COMPONENT_GUIDE.md`, `VISUAL_REGRESSION_REPORT.md`. The brief also named `PLATFORM_OWNER_GUIDE.md` and `FEATURE_AVAILABILITY_MATRIX.md`; their content lives in `OWNER_OPERATING_GUIDE.md` and `FINAL_FEATURE_MATRIX.md` (the later Stage 11 names), to keep one source for each.
