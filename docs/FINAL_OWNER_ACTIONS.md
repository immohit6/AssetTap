# Final owner actions and launch register

**This is the single consolidated list.** It replaces the scattered lists in `OWNER_ACTIONS.md`, `LAUNCH_BLOCKERS.md` and `LAUNCH_READINESS.md` (those stay as history; they now point here). Written 8 December 2026 at the end of the final development programme.

**Nothing has been bought, activated or changed in production.** No cost below is confirmed. Every figure is an **unverified estimate** from general knowledge, to be checked on the provider's current pricing page before you decide. "USD" and "AUD" are as the provider normally quotes. "Free" means a free tier exists, not that it is suitable.

**Blocks:** D = demonstration, P = controlled pilot, C = commercial launch. A letter means that gate cannot be passed without the item.

## Update 9 Dec 2026 (backend programme)

The detailed, current position is in `docs/BACKEND_COMPLETION_REPORT.md`. Changes since the first version of this register:

| Ref | Change |
| --- | --- |
| I-06, B-10 | Done (see their rows) |
| M-01 | Partly done; new finding: the Stripe test account has one webhook endpoint and it points at an old preview address (`assettap-git-dev-new-features-...vercel.app`), not at the staging site. Owner action N-01 below |
| N-01 (new) | **Owner:** in the Stripe dashboard (test mode), add or edit a webhook endpoint for `https://<staging address>/api/stripe/webhook`, copy its new signing secret into the staging Vercel setting `STRIPE_WEBHOOK_SECRET`, and redeploy. Blocks genuine payment verification (pilot, commercial) |
| N-02 (new) | **Owner:** the Stripe test account holds one stray price (`price_1Ujx2N...`, A$29 monthly, tagged starter version 0). It matches no published plan. Archive it in Stripe so nobody uses it by mistake. Does not block anything |
| N-03 (new) | **Owner decision:** the draft price versions (Essential A$29, Professional A$49, Business A$89 a month, with setup fees A$99 / A$199 / A$299) have no Stripe prices yet. Approving them (B-01, B-02) is what lets us create those prices and run the paid test properly |
| T-03 | Partly done: signed-in audit of 36 manager screens run 8 Dec (`docs/ROUTE_AUDIT.md`); re-run pending after the design team's fixes |
| S-05 | Penetration test package unchanged (`docs/PENTEST_HANDOVER.md`); nothing here is independent certification |

## Infrastructure

| ID | Requirement | Reason | Status | Who | Provider | One-off (est.) | Recurring (est.) | Configuration | Depends on | Verify | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I-01 | Supabase production on a paid plan | Free plan has no backups and low connection limits | Not done | Owner | Supabase | 0 | USD 25 per month (Pro) | Upgrade project `assettap-prod` (Sydney) | none | Dashboard shows Pro plan and daily backups | P C |
| I-02 | Point-in-time recovery | Needed to meet the 1-hour data-loss target (RPO) | Not done | Owner | Supabase | 0 | USD 100 per month add-on (varies with retention) | Enable PITR add-on | I-01 | Dashboard shows PITR window; run the restore drill in `DISASTER_RECOVERY_PLAN.md` | C (P if you want the 1 h target) |
| I-03 | One real restore drill on a spare Supabase project | Only a local restore has been rehearsed | Not done | Owner + Claude | Supabase | 0 | 0 (temporary project) | Restore latest backup to a new project, record time | I-01 | Time recorded; row counts match | P |
| I-04 | Backup of evidence photos (Supabase Storage) | A database backup does not contain stored files | Not decided | Owner | Supabase / other | 0 | Small | Decide: periodic export, or accept loss risk in writing | I-01 | Written decision | P |
| I-05 | Vercel production configuration | Commercial use needs a suitable plan, domain and env vars | Not inspected | Owner | Vercel | 0 | USD 20 per user per month (Pro) | Production env vars, region `syd1` (already in `vercel.json`), Production Branch set | none | Deploy preview works; `/robots.txt` 200 | P C |
| I-06 | Set Vercel Production Branch (staging currently serves an old branch) | Staging site still shows `dev/stage7-owner-totals` | Done 8 Dec 2026 (owner changed the branch; staging serves `dev/final-programme`). Re-verify the deployed commit before each test round | Owner | Vercel | 0 | 0 | Change branch to `dev/final-programme` for staging only | none | Staging shows `/platform/health` after login | D P |
| I-07 | Domain and DNS | A branded address and e-mail sending domain | Not done | Owner | Domain registrar | AUD 20 to 50 per year | same | Register domain, point to Vercel | none | `https://` works with the new name | P C |
| I-08 | Production migration readiness | Production has 5 of about 100 migrations | Rehearsed locally (92 checks pass) | Owner approves; Claude runs | Supabase | 0 | 0 | Follow `RUNBOOK_PRODUCTION_UPGRADE.md` after a fresh backup | I-01, I-03 | Rehearsal script passes against a copy; advisors clean | P C |
| I-09 | Database capacity and connection pooling | 1,000 simultaneous users exceeded the 1 s target in the lab | Measured locally only | Owner | Supabase | 0 | Included or per usage | Use the pooled connection string; re-run `scripts/load-test.mjs` from Australia against staging | I-01 | p95 under 1 s at the expected load | C |
| I-10 | Uptime monitoring | Nobody is paged if the site is down | Not configured (shown as "Not configured" on System health) | Owner | Any uptime service | 0 | Free to USD 20 per month | Monitor the home page and `/api/plans`; alert to your phone | I-07 | Test alert received | P C |
| I-11 | Error tracking | Errors are only in Vercel logs | Not configured | Owner | Error-tracking service | 0 | Free to USD 30 per month | Add the service (new dependency, record in DECISION_LOG) | none | A test error appears | C (P advised) |
| I-12 | Firewall and bot protection | Only app-level rate limits exist (finding S-4) | Not done | Owner | Vercel Firewall or Cloudflare | 0 | 0 to USD 20 per month | Rate-limit `/login`, `/signup`, `/api` | I-05 | Test shows blocked bursts | C |
| I-13 | Daily job frequency | Alerts run once a day on Vercel Hobby | Implemented (once daily) | Owner | Vercel | 0 | Plan dependent | Pro allows more frequent crons | I-05 | `/platform/jobs` shows runs | C |

## Commercial integrations

| ID | Requirement | Reason | Status | Who | Provider | One-off (est.) | Recurring (est.) | Configuration | Depends on | Verify | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-01 | Stripe test-mode verification | Billing has only been tested against a local stand-in | Partly: test keys are in Vercel and the Stripe test account is reachable (9 Dec). NOT complete: the account's only webhook points at an old preview, not at staging, so no genuine payment has reached the app. See BACKEND_COMPLETION_REPORT.md section 4 | Owner gives test key via the secure form; Claude runs | Stripe | 0 | 0 | Test key, test webhook to `/api/stripe/webhook`, `STRIPE_ALLOW_LIVE` unset | none | Run checkout in test mode; `/platform/billing-health` reconciliation shows no differences | P C |
| M-02 | Stripe live activation | Real payments | Not done, **not authorised** | Owner | Stripe | 0 | Per-transaction fees (about 1.7 % plus 30 cents for Australian cards; verify) | Live keys, live webhook, tax settings | M-01, B-01, B-02, S-05 | A small real payment and refund succeed | C |
| M-03 | GST and tax invoice treatment | Prices show "excluding GST"; invoices not designed | Not decided | Owner with accountant | Accountant | Advice fee | 0 | Decide inclusive or exclusive display; Stripe tax invoice settings | none | Test invoice reviewed by accountant | C |
| M-04 | Refund and cancellation procedure | Customers will ask | Process not written | Owner | none | 0 | 0 | Write a one-page policy; use Stripe dashboard to refund | B-04 | Policy reviewed | C |
| M-05 | Transactional e-mail provider | Verification, password reset and invitations use Supabase's built-in sender (heavily rate-limited); app alerts are in-app only | Not connected | Owner chooses; keys only in provider/Vercel settings | E-mail provider | 0 | Free to USD 20 per month | Create account, verify domain | I-07 | Test message arrives, not in spam | P C |
| M-06 | Branded sending domain with SPF, DKIM, DMARC | Deliverability and trust | Not done | Owner | Registrar + provider | 0 | 0 | Add DNS records the provider gives | I-07, M-05 | Provider shows domain verified; mail-tester style check | P C |
| M-07 | SMS provider | Programme says SMS only if approved | **Not approved**; not built | Owner | n/a | n/a | n/a | n/a | n/a | n/a | none (do not launch with SMS) |
| M-08 | Hosted authentication settings | Site URL, redirect URLs, confirm-email on, custom SMTP | Not inspected | Owner then Claude verifies | Supabase | 0 | 0 | Set in Supabase Auth | M-05 | Sign up on staging and receive the confirmation | P C |

## Security

| ID | Requirement | Reason | Status | Who | Provider | One-off (est.) | Recurring (est.) | Configuration | Depends on | Verify | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-01 | Rotate production `PIN_PEPPER` | It was generated in a chat session | Not done | Owner approves; Claude assists | Vercel | 0 | 0 | New value in Vercel, redeploy, re-issue the one test staff credential | I-05 | Old PIN fails, new one works; no real customer exists yet | P C |
| S-02 | Leaked-password protection | Staging advisor warning (finding S-1) | Not done | Owner | Supabase (may need paid plan) | 0 | 0 | Auth setting | I-01 | Advisor warning gone | C |
| S-03 | GitHub branch protection, secret scanning, Dependabot | `main` unprotected (finding S-8) | Not done | Owner | GitHub | 0 | 0 | Require review and the `checks` job on `main` | none | Settings page / API shows protection | P C |
| S-04 | Hosted authentication verification | Cookie attributes and MFA not inspected on hosted site (finding S-6) | Not done | Owner gives a staging login; Claude checks | Supabase | 0 | 0 | none | none | `e2e/staging-*.mjs` pass signed in | P |
| S-05 | Independent penetration test | Only internal review has happened | Not done; handover pack ready (`docs/PENTEST_HANDOVER.md`) | Owner engages | Independent tester | AUD 8,000 to 25,000 | 0 | Staging copy, test accounts, scope | I-06 | Written report; every high finding closed | C (P advised) |
| S-06 | Incident response readiness | Runbook written, never practised | Written | Owner | none | 0 | 0 | Name who decides; rehearse once | none | Rehearsal done and dated | P |
| S-07 | Suspicious-login alerting (finding S-2) | Not built | Not built | Owner decides | Provider | 0 | 0 | Accept risk or add provider feature | none | Decision recorded | C |
| S-08 | Remaining security findings | S-4 firewall, S-5 CSP inline scripts, S-9 encryption assurance | Open, none high | Owner / Claude | Providers | 0 | 0 | See `CYBERSECURITY_REPORT.md` | I-12 | Re-review | C |
| S-09 | Staff passkeys: decide whether to switch them on in production | Built and tested but off by default (decision D-088). Production needs your approval; synced passkeys (iCloud Keychain, password managers) are allowed, and you may prefer to forbid them | Built, not enabled | Owner decides; Claude sets `STAFF_PASSKEYS_ENABLED` once approved | Vercel | 0 | 0 | After the migration is applied to production (with the other pending migrations) set `STAFF_PASSKEYS_ENABLED=1`; confirm `APP_URL` is the final https address first, because a passkey is tied to the site name | T-06 | A staff member adds a passkey and signs in on a real phone; a manager switches it off and it stops | P |

## Business requirements

| ID | Requirement | Reason | Status | Who | Provider | One-off (est.) | Recurring (est.) | Configuration | Depends on | Verify | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B-01 | Approve subscription prices | Prices in the catalogue are proposals (new drafts are not published) | **Awaiting owner** | Owner | none | 0 | 0 | Publish in `/platform/pricing` | none | Website, checkout and plan builder agree (test `commercial-consistency.test.ts`) | P C |
| B-02 | Approve setup fees | Draft versions carry setup fees; published ones are zero | **Awaiting owner** | Owner | none | 0 | 0 | As above | B-01 | Checkout shows the fee before payment | C |
| B-03 | Privacy policy | Drafts only (`LEGAL_DRAFTS.md`) | Not reviewed | Owner | Australian lawyer | AUD 1,500 to 5,000 for all documents | 0 | Replace drafts on `/privacy` | none | Lawyer sign-off | P C |
| B-04 | Terms of service and customer agreement | Same | Not reviewed | Owner | Australian lawyer | included above | 0 | `/terms` and an agreement template | B-03 | Lawyer sign-off | P C |
| B-05 | Support arrangements | Who answers, hours, response targets | Not decided | Owner | none | 0 | Time | Support address on Contact page; follow `SUPPORT_RUNBOOK.md` | none | Test enquiry answered | P C |
| B-06 | Customer onboarding procedure | Guide written (`CUSTOMER_ONBOARDING_GUIDE.md`) | Written, unused | Owner | none | 0 | Time | Decide who runs onboarding calls | none | One customer completes it | P |
| B-07 | Controlled pilot acceptance criteria | When is the pilot a success? | Proposed below | Owner | none | 0 | 0 | Agree criteria | none | Signed off | P |
| B-08 | Advanced analytics on the public Business plan | Listed as "not yet available"; not built; analytics is out of scope | Owner decision | Owner | none | 0 | 0 | Keep labelled, or remove from the plan in the plan builder | none | Pricing page reviewed | C |
| B-09 | Smart Exit wording | Meaning never confirmed by owner | Open since 6 Dec | Owner | none | 0 | 0 | Tell Claude the meaning | none | Wording updated | P |
| B-10 | Owner portal access | You are not yet a platform admin | Done 8 Dec 2026: owner login added as platform owner on staging only | Owner | none | 0 | 0 | Claude adds your login as owner on staging | none | You log in with authenticator and see `/platform/health` | D P C |

## Testing the owner must run or approve

| ID | Requirement | Status | Who | Verify | Blocks |
| --- | --- | --- | --- | --- | --- |
| T-01 | Physical device tests (`PHYSICAL_DEVICE_TEST_CHECKLIST.md`) | Awaiting owner execution | Owner | Checklist signed with devices and dates | P |
| T-02 | Human usability tests (`HUMAN_USABILITY_TEST_PLAN.md`) | Results pending, no participants yet | Owner recruits | Scorecard filled | P |
| T-03 | Signed-in staging pass of every manager and owner screen (`ROUTE_AUDIT.md` gap) | Not done | Owner gives login; Claude runs | Register updated | P |
| T-04 | Firefox and WebKit automated runs | Not run here (browsers not installable in this sandbox) | CI or Claude on a machine that can download them | `E2E_ALL_BROWSERS=1 npx playwright test` passes | P |
| T-05 | Real e-mail and payment end-to-end on staging | Not done | After M-01 and M-05 | New customer journey completes | P C |
| T-06 | Staff passkeys on real phones (iPhone and Android, fingerprint or face, and a phone with no biometric) | Backend verified with a virtual phone only; no real device has been used | Owner; Claude supplies the steps once Codex's screens are in | Add a passkey, scan a label, collect and return with it; remove it; check PIN still works; checklist updated | P |

## Proposed controlled pilot acceptance criteria (for your approval)
1. Two facilities for 4 weeks, with managers trained using the onboarding guide.
2. Zero duplicate allocations and zero lost returns in the ledger review.
3. At least 90 % of collections and returns completed by staff without help (measured by the usability scorecard).
4. No unresolved high-severity defect; every medium defect has an owner and date.
5. Daily job ran on at least 95 % of days; System health shows no "Act now" item for more than a day.
6. A restore drill and one incident rehearsal completed and dated.
