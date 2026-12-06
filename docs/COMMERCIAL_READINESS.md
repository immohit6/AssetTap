> **Partly superseded.** The current, verified readiness checklist and findings register are in `docs/RELEASE_READINESS.md`; the plan is in `docs/MASTER_ROADMAP.md`. This page is kept for its plain-English product description and known-limits discussion.

> **6 Dec 2026:** superseded for launch decisions by `docs/LAUNCH_READINESS.md` and `docs/LAUNCH_BLOCKERS.md`. Nothing here is a claim of compliance or certification.


# Commercial readiness

Honest status as of the security-hardening pass. "Done" means implemented and covered by automated tests unless
stated otherwise. Items under "Before the first paying customer" are required; they are mostly not code.

## What AssetTap does (plain English)

Care homes share equipment between shifts: ward phones, radios, medication-room keys, tablets. Today that is a
whiteboard or memory, so things go missing and nobody knows who last had them.

- Every item gets a QR label. A staff member scans it, signs in with their Employee ID (or a 6-digit PIN) and taps **Collect**; at the
  end of the shift they scan again and tap **Return**. No app, no account. A shared ward tablet does the same with
  one screen.
- If something is broken they tap **Report fault**; it can't be handed out again until a manager clears it.
- Managers see a live board (who has what, since when, overdue flags), print labels, manage staff PINs and tablets,
  and download a full history. Every action is recorded and can't be edited afterwards.
- It stores no resident information, only staff first names/display names, equipment, and timestamps.

## Done: security controls

| Area | Control |
| --- | --- |
| Tenant isolation | RLS on every table; no direct writes by any app role; membership re-checked in every manager function; tested against a second organisation |
| Staff identity | Per-facility HMAC PIN hashes with server-only pepper; DB leak alone cannot reveal PINs |
| Brute force | Per-source 5/15 min; facility 60/15 min and **100/24 h**; serialised so parallel bursts cannot slip through (tested on real Postgres); generic errors; manager alert + unlock (evidence kept) |
| Integrity | One open custody row per asset (unique index); idempotent retries; append-only event ledger and **admin audit log** (tamper-proof for every role incl. owner via trigger) |
| Kiosks | One-time enrolment link (POST only), hashed httpOnly SameSite=Strict device cookie, instant revoke, session wipe on action and after 30 s idle |
| Secrets | Service-role key and pepper server-only; build fails if referenced in client code; 0 hits in client bundle |
| Web | CSP (frame-ancestors none, object-src none, form-action self, connect-src self), HSTS, nosniff, no-referrer and no-store on QR pages, noindex on private routes |
| Supply chain | Pinned dependencies + lockfile; `npm audit` clean; CI runs audit; Dependabot weekly |
| Database hygiene | Every function pins `search_path`; default privileges revoked; Supabase advisor reviewed |
| Operations | Server errors logged as structured JSON without PINs/tokens; PIN-attempt retention purge |
| Input | zod validation on every server action; CSV export neutralises formula injection |

## Known limits of the design

1. **One secret identifies a person (and the owner chose the Employee ID as that secret).** Random 6-digit PINs make
   guessing slow (about 100 guesses/day per facility) and noisy. **Employee IDs are far easier to guess** (badges,
   rosters, often sequential): at a 30-person site with 4-digit sequential IDs an attacker who can scan a label will
   probably impersonate someone within a day, and the history would name the wrong person. Random-PIN mode is still
   offered in the import. For customers who need dependable audit trails, build Employee ID + self-chosen PIN first.
   Say this plainly in sales material and let each customer choose.
2. **Lockout is a denial-of-service lever.** Anyone who can scan a label can lock PIN entry at that site until a
   manager unlocks it. This is deliberate (safety over availability); managers see a red banner and one-click unlock.
3. **Labels are bearer secrets.** Anyone holding a label URL can open the PIN screen. Rotate the token if a label is
   lost or photographed publicly.
4. **Client IP trust.** Rate-limit sources use the right-most `x-forwarded-for` entry; this is correct behind Vercel
   (it sets the header). Re-check if you change host or add a CDN.

## Before the first paying customer (must do)

**Legal and privacy** (needs a lawyer, not code)
- Real privacy policy and terms (the pages are DRAFT placeholders). Staff names and timestamps are personal
  information under the Privacy Act 1988; plan for the Notifiable Data Breaches scheme (written incident process).
- Customer agreement / data processing terms; list sub-processors (Supabase, Vercel, any email/error vendor).
- Decide data retention and deletion on contract end.

**Hosting and data**
- Move Supabase to **Sydney (ap-southeast-2)**; the current test project is in Tokyo and the region cannot change.
- Use a paid Supabase plan for production: automatic backups / point-in-time recovery, no auto-pausing (free projects
  pause after inactivity), support. Do a restore drill and write it down.
- Separate projects for staging and production. Never run `seed.sql` in production.
- Custom SMTP for auth emails (the default sender is heavily rate-limited).

**Account security**
- Turn **Confirm email** back on; enable leaked-password protection and MFA for managers in Supabase.
- Build password reset, change email, and invite additional managers (not built yet).
- Staff sign-in model: the owner chose Employee ID as the sign-in (random PIN remains available). Strongly consider adding Employee ID + self-chosen PIN with per-person lockout before selling to sites that rely on the audit trail.
- Allow editing facility settings (time zone, overdue hours) after onboarding (not built yet).

**Assurance**
- Browser tests for the manager screens (not written; the staff flows have been browser-tested once, manually
  scripted, not in CI).
- Independent penetration test or at least a third-party review of `supabase/migrations/*` and the server actions.
- Accessibility audit against WCAG 2.1 AA (keyboard and labels were built in, never audited).
- Load test of the staff action path (the per-facility lock serialises PIN attempts; fine for care-home volumes,
  measure before selling to very large sites).

**Operations**
- Error monitoring and uptime alerts (e.g. Sentry + a status check), an on-call/incident routine, a real security
  contact (`SECURITY.md` uses a placeholder), and a support email.
- Billing: Stripe test mode -> plan limits (next on the roadmap, deliberately not started).

## Roadmap order

Stripe test-mode subscriptions with server-side plan limits, custody transfers, overdue email alerts, multi-facility
switching, platform owner dashboard, staging on Vercel after approval.
