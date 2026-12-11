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
| N-01 progress (10 Dec 2026) | **Claude** pointed the existing Stripe test webhook (`we_1Ujvy...`, 9 events, exactly those the app handles) at `https://assettap-staging.vercel.app/api/stripe/webhook`. Its signing secret did not change. **Still needed from the owner:** confirm the staging address is correct, and confirm the `STRIPE_WEBHOOK_SECRET` saved in Vercel matches this endpoint's signing secret (Stripe dashboard, Webhooks, Reveal); if not, update it in Vercel and redeploy. No genuine test payment has run yet |
| N-02 (new) | **Owner:** the Stripe test account holds one stray price (`price_1Ujx2N...`, A$29 monthly, tagged starter version 0). It matches no published plan. Archive it in Stripe so nobody uses it by mistake. Does not block anything |
| N-03 (new) | **Owner decision:** the draft price versions (Essential A$29, Professional A$49, Business A$89 a month, with setup fees A$99 / A$199 / A$299) have no Stripe prices yet. Approving them (B-01, B-02) is what lets us create those prices and run the paid test properly |
| T-03 | Signed-in staging pass of every manager and owner screen (`ROUTE_AUDIT.md`) | Done 8 to 10 Dec 2026: 36 manager screens, a facility-manager and a restricted-viewer login, and 21 platform pages; 0 errors; the three sideways-scroll defects were fixed by Codex; one colour-contrast defect on the Handover page remains with Codex. Re-run after each design change. Data-changing actions went through the same functions the pages use, not by clicking every form | Claude | Pass table in `ROUTE_AUDIT.md` | P |
| S-05 | Penetration test package unchanged (`docs/PENTEST_HANDOVER.md`); nothing here is independent certification |

## Update 10 Dec 2026 (compliance, legal drafts and passkeys)

| Ref | Change |
| --- | --- |
| L-01 | **Owner + lawyer:** approve the Privacy Policy and Terms of Service and set their effective date. Full review drafts are implemented for staging. See [the publication review](legal/PUBLICATION_REVIEW.md). Blocks P C |
| L-02 | **Owner:** confirm the contracting legal name, ABN, business address and privacy contact. Agree the governing-law clause, notice periods, retention policy and liability position with the lawyer. Blocks P C |
| L-03 | **Owner + accountant:** decide GST (register at A$75,000 turnover or earlier) and whether prices are shown excluding or including GST (M-03). The Australian price rules favour showing the GST-inclusive total. Blocks C |
| L-04 | **Owner (Stripe dashboard):** set your business name, ABN, GST registration and "Tax invoice" wording in Stripe invoice settings, save your Terms URL, and turn on customer receipts. Blocks C. Do before I turn on checkout consent |
| L-05 | **Claude (after L-04 and your OK):** make checkout require consent to the Terms, and collect the customer's ABN and billing address. Small change in `lib/billing/stripe.ts`. Blocks C |
| L-06 | **Claude + Codex (after the lawyer fixes the versions):** record which Terms and Privacy versions each organisation accepted, with who and when; Codex adds a required, un-ticked checkbox at signup. Contract in `docs/AUSTRALIAN_COMPLIANCE.md` section 9. Blocks C (P advised) |
| L-07 | **Owner:** display name, ABN and contact in the site footer once supplied (Codex), and review every marketing claim is true on publication day. Blocks P C |
| L-08 | **Owner:** insurance advice (cyber and professional indemnity), trading-name registration if you trade under another name, and a written refund policy (M-04). Customers in aged care may ask for the insurance certificate. Blocks C |
| U-01 | **Claude, before live payments:** upgrades are charged immediately (D-091). A card needing 3D Secure authentication is refused safely (nothing charged, nothing unlocked) because the flow has no authentication step. Route those upgrades through Stripe Checkout or the billing portal. Blocks C |
| U-02 | **Owner:** assign Inspections, Equipment dock and Custom forms to a plan. They are in no paid plan, so no upgrade prompt can offer them and paying customers cannot use them. Blocks P C |
| U-03 | **Claude + Codex:** run an upgrade end to end through the signed-in app on staging (throwaway owner login, fictional Essential facility, Stripe test card) once Codex has shipped the change-page copy (handoff item 2). The charge-now rule and the quote are already tested against Stripe test mode directly. Blocks C |
| U-04 | **Claude (after you choose the e-mail provider, M-05/M-06):** e-mail the plan owner when a team member asks for an upgrade. Today the request is recorded, audited and shown on the billing page only |
| T-03, I-08 | Updated in place below |

The full checklist, with what is in place and what is not, is `docs/AUSTRALIAN_COMPLIANCE.md`.

## Register by group (10 Dec 2026)

Each ID links to its row in the tables that follow. "Blocks" is D (demonstration), P (controlled pilot) or C (commercial launch).

| Group | Items |
| --- | --- |
| **1. Defects Claude can fix now** | None open that is not waiting on a decision or a service. Waiting on you first: L-05 (needs L-04), L-06 (needs L-01), M-01 (needs N-01 and N-03), M-05 (needs your provider choice). One design-side defect: Handover page colour contrast (Codex) |
| **2. Tasks for Codex** | Passkey screens (`docs/TEAM_HANDOFF.md`); Handover contrast fix; Admin-log pointer line; terms and privacy publishing and checkbox (L-01, L-06); GST-inclusive price display and footer ABN (L-03, L-07); reconcile with `main` (14 conflicting files) |
| **3. Owner approvals and provider access** | B-01 and B-02 (prices and setup fees), B-05, B-07, B-09, N-01 (Stripe webhook), N-03, M-05 (email provider), M-03 and L-03 (GST), L-02, L-04, S-01 (rotate pepper), S-09 (passkeys in production), S-03 (GitHub protection), M-02 (live Stripe, **not authorised**) |
| **4. Paid infrastructure** | I-01 Supabase Pro, I-02 point-in-time recovery, I-05 Vercel plan, I-07 domain, I-10 uptime monitoring, I-11 error tracking, I-12 firewall, M-05 email provider |
| **5. Physical-device and human tests** | T-01 devices, T-02 usability, T-06 passkeys on real phones, T-04 Firefox and Safari runs, I-03 restore drill |
| **6. Independent security and legal** | S-05 penetration test (`docs/PENTEST_HANDOVER.md`), B-03 and B-04 and L-01 legal review, L-03 accountant, L-08 insurance |
| **7. Deferred, do not block launch** | M-07 SMS, B-08 advanced analytics, S-07 suspicious-login alerting, renewal-reminder email, staff passkeys on the shared tablet and for managers |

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
| I-08 | Production migration readiness | Production has 5 of 80 migrations (75 pending) | Rehearsed on a real local Postgres on 10 Dec 2026: 75 pending migrations apply and 107 of 107 checks pass (includes staff passkeys). Staging has all 80 applied | Owner approves; Claude runs | Supabase | 0 | 0 | Follow `RUNBOOK_PRODUCTION_UPGRADE.md` after a fresh backup | I-01, I-03 | Rehearsal script passes against a copy; advisors clean | P C |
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


## Added by the independent audit remediation (11 Dec 2026)

| Ref | Requirement | Owner or agent | Status | Blocks |
| --- | --- | --- | --- | --- |
| AU-01 | Approve and publish the final Terms and Privacy text (version names, effective date), then run `legal_publish_version` per environment. Until then checkout does not ask for acceptance. | Owner + lawyer | Backend built and tested; waiting on text | Commercial launch |
| AU-02 | Decide the faster job schedule (finding 21): Vercel Pro cron, GitHub Actions schedule or Supabase pg_cron. Overdue and handover alerts currently run once a day. | Owner | Pending (cost) | Pilot with alerts; commercial launch |
| AU-03 | Keep `platform_switches.customer_delete` OFF on production; enable only with explicit approval. | Owner | On in staging only | Production deletion |
| AU-04 | Connect the email provider, then verify duplicate suppression with the idempotency key. | Owner | Pending provider | Commercial launch |
| AU-05 | Re-run the signed-in audit on staging after Codex's next batch, including the new settings and checkbox screens. | Claude | Waiting on Codex | Pilot |
