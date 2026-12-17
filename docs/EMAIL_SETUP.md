# Email setup: branded AssetTap emails (Issue 4)

**Status: templates written and in the repository; NOT yet configured in any Supabase project.** Nothing below has been
done on staging or production. Each step needs the owner (or someone with the owner's approval) because it touches DNS,
a paid or free email provider account, and Supabase project settings.

## Why

Supabase's built-in email sender is for testing only. It sends a few emails per hour, from a generic `supabase.io`
address, with plain Supabase wording, and it often lands in spam. Customers signing up for AssetTap must get emails that:

- come from an AssetTap address (for example `no-reply@assettap.com.au`);
- use AssetTap wording and colours;
- land in the inbox (SPF, DKIM and DMARC set up for the domain);
- link back to `https://assettap.vercel.app/auth/confirm` (or the final custom domain).

## What is in the repository

| File | Used for |
| --- | --- |
| `supabase/templates/confirmation.html` | Confirm sign-up |
| `supabase/templates/recovery.html` | Reset password |
| `supabase/templates/magic_link.html` | Sign-in link (not used today; kept consistent) |
| `supabase/templates/email_change.html` | Confirm a new email address |
| `supabase/templates/invite.html` | Invitations (future team invites) |
| `supabase/templates/subjects.json` | The subject line for each template |
| `scripts/build-email-templates.mjs` | Regenerates all five from one layout (`node scripts/build-email-templates.mjs`) |

The templates use the token-hash link style (`{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=...`). The
`/auth/confirm` page accepts these, signs the person in and sends them on: sign-up to `/onboarding`, password reset to
`/reset-password`. Only listed destinations are allowed (no open redirect). No images are loaded from outside, and there are
no tracking pixels.

The MFA-reset notice (sent after a service administrator resets someone's authenticator) is sent by AssetTap itself, not by
Supabase. It goes through the same email provider once `lib/notifications/sender.ts` is connected (see step 6).

## Steps (do staging first, then production with approval)

### 1. Choose an email provider (owner decision; may cost money)

Any SMTP provider works with Supabase, for example Resend, Postmark, Amazon SES or SendGrid. Most have a free tier that
covers early volumes. **Do not sign up for a paid plan without the owner's approval.** Record the choice in
`docs/DECISION_LOG.md`.

### 2. Verify the sending domain at the provider

Add the DNS records the provider shows for `assettap.com.au` (or a sub-domain such as `mail.assettap.com.au`):

- **SPF**: a TXT record such as `v=spf1 include:<provider's SPF host> ~all`. A domain may have only ONE SPF record; merge
  with any existing one (for example Google Workspace's `include:_spf.google.com`).
- **DKIM**: the provider's CNAME or TXT records (usually two or three).
- **DMARC**: a TXT record at `_dmarc.assettap.com.au`, starting with monitoring only:
  `v=DMARC1; p=none; rua=mailto:admin@assettap.com.au`. After two to four weeks of clean reports, move to
  `p=quarantine`, then `p=reject`.
- Optional: a custom return-path or bounce domain, if the provider offers one.

Wait for the provider to show the domain as verified.

### 3. Connect Supabase to the provider (per project)

Supabase dashboard → project → **Authentication → Emails → SMTP Settings** → enable custom SMTP:

- Sender email: `no-reply@assettap.com.au`
- Sender name: `AssetTap`
- Host, port, username and password: from the provider. **Enter the password only in the Supabase dashboard. Never in chat, the repository or a document.**

Then **Authentication → Rate Limits**: raise "emails sent per hour" from the default to a sensible number (for example 100).

### 4. Paste the templates

**Authentication → Emails → Templates**. For each template, paste the subject from `subjects.json` and the whole HTML
file as the body: Confirm signup, Reset password, Magic link, Change email address, Invite user.

### 5. URL configuration

**Authentication → URL Configuration**:

- Site URL: `https://assettap.vercel.app` (staging: the staging app URL, or `http://localhost:3000` for local testing).
- Redirect URLs: add `https://assettap.vercel.app/auth/confirm` (and the staging and local equivalents).
- Confirm "Secure email change" and "Confirm email" are **on**.

### 6. Connect AssetTap's own notices

`lib/notifications/sender.ts` returns no sender today, so alert emails and the MFA-reset notice are queued but not sent.
Connecting the same provider there (one small change plus a server-only API key in Vercel) is a separate, approved
task (M7.1).

### 7. Check it worked (record the evidence in `docs/PROGRESS.md`)

1. Sign up on staging with a test inbox. The email should come from AssetTap, show the AssetTap design, and the button
   should land on `/onboarding` signed in.
2. Use "Forgot password". The link should open `/reset-password` and the new password should work.
3. Check the email headers show `spf=pass`, `dkim=pass` and `dmarc=pass`.
4. Try it with Gmail and Outlook to see if it lands in the inbox, not spam.

Until step 7 has been done and recorded, Issue 4 is **implemented, but needs external configuration**. It is not complete.

## The sending addresses live in the owner portal (added 13 Dec 2026)

The addresses and display names AssetTap's own emails are sent from are entered in the owner portal under **Company details, Emails Asset Tap sends**, in four groups:

| Group | Used for | If empty |
| --- | --- | --- |
| Staff | overdue, handover, task, inspection and fault alerts to staff | uses the admin address |
| Admin | plan, billing, invitation and security notices to managers and account owners, and win-back messages | nothing admin can be sent |
| Billing | invoices, receipts and payment notices (nothing queued sends one yet; the address is ready) | uses the admin address; replies go to the accounts email if set, else support |
| Promotional | marketing only | nothing promotional can be sent (never falls back) |

The app reads them with `getContacts().senders` (`lib/company.ts`, rules in `pickSenders` in `lib/company-format.ts`) and every email is addressed in one place, `lib/notifications/streams.ts`:

- Queued alerts (`drainOutbox`) are all **staff** emails. The authenticator-reset notice (`drainAccountNotices`) and the plan-change notice to the owner (`drainOwnerNotices`) are **admin** emails. A new alert kind cannot be added without choosing its stream (it is a type error).
- `addressed(message, stream, routing)` stamps `from`, `stream` and `replyTo`; whatever a caller put there is replaced. Replies go to the support address (promotions: the sales address).
- With no address for a kind, that drain claims nothing and the work waits in its queue until the owner enters one. Staff alerts fall back to the admin address; promotions never fall back, and nothing but a promotion is ever sent from the promotional address.
- Promotional email must go through `addressedPromotion`, which also refuses to build a message without two https unsubscribe links: `unsubscribeUrl` (a page) and `unsubscribeOneClickUrl` (the address a mail program POSTs to). Both come from `unsubscribeUrls(appUrl, userId)` in `lib/marketing.ts`: a link signed with a key derived from `PIN_PEPPER`, so it cannot be forged for someone else and needs no sign-in.
- **Consent is checked by the sender, every time.** A person is subscribed only if they ticked "News and offers from Asset Tap" in Settings (off by default). Before sending any promotional email, ask `marketing_is_subscribed(user_id)` (service role); no record means no. Every change, including unsubscribes, is kept in the append-only `marketing_consent_events`. Account, security, billing, plan and safety emails are not promotional and are never governed by this choice.
- **Provider: send both List-Unsubscribe headers.** `List-Unsubscribe: <unsubscribeUrl>, <unsubscribeOneClickUrl>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), so Gmail and Apple Mail show their own Unsubscribe button. `/api/unsubscribe` accepts only POST. `/unsubscribe` only shows a button, so mail scanners that open every link cannot unsubscribe anyone by accident.
- **Send a test email** (Company details, one button per group): sends one clearly labelled test to the owner's OWN sign-in address, from the SAVED address of that kind. The recipient is returned by the database after it checks the owner role and a fresh authenticator code, applies a limit of 10 an hour and audits it, so the button cannot be used to mail anyone else. Nothing is sent, counted or audited until a provider is connected and an address is saved for that kind.
- **When the provider is connected in `lib/notifications/sender.ts`:** send each message from `message.from`, set `Reply-To` from `message.replyTo`, add `List-Unsubscribe` from `message.unsubscribeUrl`, and refuse (and log without personal data) any message that has no `from`. Only addresses and names are stored: the provider's API key or SMTP password go only in the host's environment settings, never in the owner portal, the database or the repository.

Supabase's sign-in emails (confirm account, reset password) are sent by Supabase itself, so that address has to be entered once in the Supabase dashboard under Authentication, Emails, SMTP Settings. The portal cannot change that.
