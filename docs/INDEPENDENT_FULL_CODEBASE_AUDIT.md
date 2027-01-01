# Independent full-codebase audit and remediation

**Audited baseline:** integration commit `917efab8a171a9459c4da57925623b480f36ba18` (the independent reviewer's commit). **Remediation HEAD at the time of writing:** see the git log of `dev/final-programme` (last commit before this file: `c8b7a0f` plus the follow-up migration commit). Nothing here was deployed to production, live Stripe was not enabled, and no new commercial feature was added. The audit and fixes were done by the backend agent. It is not an independent security certification and it does not say the application is production-ready.

Classification used: **Confirmed** (reproduced against HEAD), **Suspected**, **Disproved**, **Pending external** (needs infrastructure, a provider, a physical device or the owner).

## 1. Release recommendation

**Not ready for a commercial launch yet.** All 22 reported findings were checked against the latest HEAD. 20 are confirmed and fixed in the repository with regression tests, 1 (finding 21) is pending paid infrastructure, and 1 (finding 18) is built but only takes effect once the owner publishes approved legal text. Remaining launch blockers are not code defects: real Stripe test transactions, a real email provider, the production upgrade (production has 5 of 89 migrations), paid database backups, a real-device test of passkeys and kiosks, the lawyer's review and an independent penetration test. CI passing is not evidence of any of those.

## 2. Evidence of this pass (real command output, local, this session)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npm run lint` | 0 errors, 4 warnings (unused disable directives) |
| `node scripts/migration-lint.mjs` | passed (89 migrations, none edited after being applied) |
| `npm test` (final full run, before the follow-up index migration) | 158 files passed; the only 4 failures were the new legal tables missing a foreign-key index and one trigger function open to `anon`. Fixed by migration `20270117000500`; the 4 files were then re-run and pass (49 tests) |
| `npm run build` | compiled successfully |
| Production-upgrade rehearsal on real Postgres (`scripts/rehearse-upgrade.mjs`) | 116 passed, 0 failed (all migrations applied to a production-shaped copy) |

Not run here: the browser end-to-end suite, any run against hosted staging from the web server (the sandbox cannot reach it), any real Stripe transaction, any real phone.

## 3. Findings

For each: root cause, fix, and the regression test that fails before the fix and passes after it. Line numbers are at the remediation HEAD.

| ID | Sev | Status | Summary |
| --- | --- | --- | --- |
| F1 | High | Confirmed, fixed | Customer deletion safety was only in the server action. Now enforced in the database: `platform_org_delete` refuses unless the `customer_delete` switch is on in `platform_switches` (`20270117000200_org_delete_hardening.sql:41`). Switch is ON in staging only. Test `tests/db/org-delete-hardening.test.ts`. |
| F2 | High | Confirmed, fixed | Photo cleanup after an organisation delete could fail silently and leave files. Paths are queued in the same transaction (`storage_cleanup_queue`) and drained with retry by `lib/org-delete.ts` and the daily job. `tests/db/org-delete-hardening.test.ts`, `tests/unit/org-delete.test.ts`. |
| F3 | High | Confirmed, fixed | A legacy setup-fee setting could override a published zero setup fee. `resolveSetupPriceId` (`lib/billing/pricing.ts:55`) now returns null for a published zero fee. `tests/unit/pricing-resolution.test.ts`. |
| F4 | High | Confirmed, fixed | A catalogue lookup failure fell back to legacy `STRIPE_PRICE_*` prices. Lookup errors now fail closed (`checkout_unavailable`). Same test file. |
| F5 | High | Confirmed, fixed | Simultaneous checkouts, two tabs or a delayed webhook could create two subscriptions. Per-organisation lock (`billing_lock_acquire`, `20270117000100_billing_hardening.sql:18`), fresh state re-read under the lock (`lib/billing/checkout.ts`), and the webhook cancels a duplicate subscription (`cancelExtraSubscription`). `tests/db/billing-hardening.test.ts`, `tests/unit/checkout-promotion.test.ts`, `tests/unit/billing-route.test.ts`, `tests/db/customer-journey.test.ts`. |
| F6 | High | Confirmed, fixed | Competing plan changes were not serialised across the Stripe call. `changePlan` runs inside the lock (`lib/billing/plan-change.ts:48`). `tests/unit/plan-change.test.ts`. |
| F7 | High | Confirmed, fixed | An accepted price or upgrade quote was not bound to the charge. `changePlan` re-previews and returns `quote_changed` if the amount due rose above what the customer accepted (tolerance max(100 cents, 2%)); a failed preview never charges. Same test file. |
| F8 | High | Confirmed, fixed | A plan change was reported as successful before the database confirmed activation. Result now carries `confirmed`; the page says "received, confirming" otherwise. Same test file. |
| F9 | Medium | Confirmed, fixed | Plan-version stamping was a separate call that could be lost. It is now in the same transaction as the billing event (`apply_billing_event`, `p_price_id`). `tests/db/billing-hardening.test.ts`. |
| F10 | High | Confirmed, fixed | A subscription event on an unknown price could be applied, and equal-second events could reactivate a cancelled subscription. Unknown prices are recorded as `unknown_price:*` and ignored; a lookup failure returns HTTP 500 so Stripe retries (`app/api/stripe/webhook/route.ts:40`); an equal-timestamp active event after cancellation is `ignored_old`. `tests/unit/billing-route.test.ts`, `tests/db/billing-hardening.test.ts`. |
| F11 | High | Confirmed, fixed | Any double shift was accepted. Manager-approved pairs are stored (`facilities.double_shift_pairs`), enforced in `_resolve_shift` (`20270117000300_shift_integrity.sql:24`), and set with `set_facility_double_shifts`. `tests/db/shift-integrity.test.ts`. |
| F12 | High | Confirmed, fixed | An unavailable or unknown shift choice silently fell back to another shift and gave a wrong deadline. It is now refused with `shift_unavailable` / `double_shift_not_allowed`. `tests/db/shift-integrity.test.ts`, `shift-rules`, `shift-policy`. |
| F13 | Medium | Confirmed, fixed | `checkPhoto` accepted any file that began with a JPEG signature. It now requires exactly one frame header with believable dimensions (16 to 8000 px, 25 MP), an end marker, no trailing bytes, and refuses comments and any other application blocks. `lib/evidence.ts:19`, `tests/unit/evidence.test.ts`. |
| F14 | Medium | Confirmed, fixed (wording) | Screens and comments said scanning a QR label "is the proof" of being on site. A label can be photographed. Wording changed in `app/manage/maintenance/page.tsx:185`, `app/a/[token]/tasks/page.tsx:12`, `app/a/[token]/inspect/page.tsx:11` and the run page badge; test `tests/unit/no-attendance-claims.test.ts` blocks the claim. Residual risk (a photographed label) is documented, not eliminated. |
| F15 | Medium | Confirmed, fixed | Only `/a/<token>` had privacy headers; `/a/<token>/tasks`, `/inspect` and the kiosk enrolment link leaked the token via Referer and could be cached or indexed. Now `/a/:path*` and `/kiosk/:path*` send `no-referrer`, `no-store, private` and `noindex` (`next.config.ts:22,53`). `tests/unit/token-route-headers.test.ts`. |
| F16 | Medium | Confirmed, fixed | During a database outage every request waited for the 1.5 s timeout. Failed reads now back off for 5 s and keep the last known switch value; with no earlier value the site fails open on purpose (returns and history must keep working). `lib/system-status.ts`, `tests/unit/system-status.test.ts`. |
| F17 | Medium | Confirmed, fixed | If the rate counter was down, every limit was allowed, including the operator console sign-in. The operator sign-in now fails closed (`lib/throttle.ts:22`, `app/platform/login/actions.ts`). Customer sign-in, sign-up and reset stay fail-open by design (Supabase Auth has its own limits; staff PIN limits are in the database). `tests/unit/throttle.test.ts`. |
| F18 | High | Confirmed, fixed in code; **pending owner input to switch on** | No record existed of which Terms and Privacy versions a person accepted. New append-only `legal_versions` / `legal_acceptances` (`20270117000400_legal_consent.sql`); checkout refuses with `legal_required` until the versions in force are accepted (`lib/billing/checkout.ts:67`); sign-up can record acceptance. Nothing is enforced until the owner runs `legal_publish_version` with the lawyer-approved text, so behaviour today is unchanged. `tests/db/legal-consent.test.ts`, `tests/unit/checkout-promotion.test.ts`. Needs: final text, version names, effective date, and Codex's checkbox. |
| F19 | Low | Confirmed, fixed | Sign-up and password-reset replies said a link was sent even when the provider refused. Failures now say so; a "too soon" reply is worded truthfully for sign-up and indistinguishable from success for reset (no account is revealed). `app/auth-actions.ts:14,69,109`, `tests/unit/auth-email-messages.test.ts`. |
| F20 | Medium | Confirmed, fixed | No defined retention for the sign-in accounts of a deleted customer. Sole-membership accounts are queued for deletion after 30 days (platform staff excluded) and removed by the daily job (`account_retention_queue`, `drainRetiredAccounts`). `tests/db/org-delete-hardening.test.ts`, `tests/unit/org-delete.test.ts`. |
| F21 | Medium | **Pending external** | Overdue, handover and notification processing runs once a day (`vercel.json`, 19:00 UTC) because the free Vercel plan allows nothing more. A 15-minute cadence needs either Vercel Pro cron, a GitHub Actions schedule or Supabase pg_cron calling `/api/jobs/notifications` with `CRON_SECRET`. The route is safe to call often (rows are claimed with `skip locked`; sweeps are idempotent). `tests/unit/cron-config.test.ts` currently pins the daily limit and must be changed with the infrastructure. Owner decision and cost required. |
| F22 | Medium | Confirmed, fixed | A lost "sent" report aborted the pass and re-sent the message after the 15-minute lease. Each message now carries `idempotencyKey = assettap-notification-<id>`, the report is retried three times, one failed report no longer stops the batch, and the result counts `unconfirmed`. The sender contract requires honouring the key. `lib/notifications/drain.ts`, `tests/unit/notifications.test.ts`. No provider is connected yet, so real duplicate suppression is **unverified until the email provider is wired**. |

## 4. Residual risks and things this audit did not prove

- Subscription upgrade with a card that needs 3-D Secure: refused safely with nothing charged, but the customer sees a card-declined style message (tracked U-01 before live payments).
- A refund of an extra subscription cancelled by the webhook is an operator action.
- A photographed QR label still opens the label page; staff PIN or passkey is the real identity check.
- Passkeys and kiosks have not been run on real devices (T-06).
- Idempotent sending depends on the provider honouring the key; not yet testable.

## 5. Source inventory and review coverage

Tracked files at HEAD: about 716 (app 170, components 59, lib 91, migrations 89, unit tests 76+, database tests 88+, e2e 23, scripts 11, docs 80+, workflows 3).

| Area | Coverage in this pass |
| --- | --- |
| Billing: checkout, plan change, webhook, pricing, entitlements, upgrade prompts | Read in full and changed; unit + database tests added |
| Organisation delete, export, retention, storage cleanup | Read in full and changed |
| Shift resolution, double shifts, deadlines | Read in full and changed |
| Notifications drain, outbox claim/complete | Read in full and changed |
| Evidence photo validation, evidence storage | Read in full and changed |
| Token routes, security headers, proxy, maintenance switch, rate limit | Read in full and changed |
| Sign-up, login, reset, platform sign-in | Read in full; messages and throttle changed |
| Auth/MFA, RLS and grants, SECURITY DEFINER catalogue | Covered by the existing catalogue tests (`privilege-catalogue`, `rls`, `integrity`), which pass; individual historical function overloads were **not** re-read one by one |
| Passkeys, kiosk, staff credentials | Reviewed earlier in this programme; not re-read line by line in this pass |
| Custody operations, imports, CSV exports, reports, inspections, tasks, faults, quarantine | Existing test suites pass; **not** re-audited line by line |
| Frontend accessibility and mobile layouts | Staging signed-in audit earlier (36 manager pages, 0 accessibility errors, one contrast defect) and the platform pages; not re-run on this HEAD |
| Dependencies, CI | `npm audit`/security workflow exist; not re-run here |

## 6. Explicitly unreviewed

Line-by-line review of every migration's historical function overloads, every report query, the import/CSV parsers, the e2e suites, and all marketing pages. Hosted behaviour (staging site, Vercel, Stripe, email) could not be exercised from the sandbox in this pass.

## 7. Outstanding external or physical tests

Real Stripe test-mode transactions (checkout, renewal, failed payment, cancellation, refund, 3-D Secure); real email delivery and duplicate suppression; real-device passkey, QR and kiosk tests; hosted backup/restore drill (needs the paid database plan); load test from Australia against staging; independent penetration test; lawyer review of the Terms and Privacy Policy.

## 8. For Codex (frontend), see `docs/TEAM_HANDOFF.md`

Hidden field `accepted_due_cents` on the change-plan form; `plan_busy` and `plan_quote_changed` copy; the `?changed=pending` notice; a "Terms and Privacy" checkbox sending `accept_legal=1` on sign-up and on the payment page, with `legal_required` copy; approved-double-shift settings using `set_facility_double_shifts`; staff messages for `shift_unavailable` and `double_shift_not_allowed`; the Handover contrast fix.
