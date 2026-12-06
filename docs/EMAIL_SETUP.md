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
