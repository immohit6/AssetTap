# Runbook: lost authenticator (MFA recovery)

Two separate procedures. Never reset an authenticator because of an email or a request alone.

## A. Customer managers (in the operator portal)

1. The person signs in with their password, reaches the code screen and chooses **Ask for a reset**. They describe what happened and may give a call-back number. Nothing is reset at this point.
2. A **service administrator** or **platform owner** opens `/platform/mfa-recovery` (portal sign-in plus their own authenticator).
3. **Verify identity by calling the phone number on file** (from sign-up), not a number given only in the request. Confirm:
   - full name;
   - organisation;
   - role;
   - something only they would know (for example the facility name and roughly when they last signed in).

   If the number on file does not answer, or details don't match, **reject** the request with a note.
4. Record **how** you verified (at least 10 characters) and a reason, then choose **Reset authenticator**. If the portal asks for a fresh code, enter it. Sensitive actions need a code entered in the last 10 minutes.
5. What happens automatically:
   - the authenticators are removed;
   - every session is ended;
   - the person must set up a new authenticator before anything else works;
   - an email tells them it happened (once an email provider is connected; until then it is queued);
   - the decision is permanently logged.
6. You cannot decide your own request. Decided requests cannot be changed or deleted.

## B. Platform staff (two people, outside the portal)

The portal refuses to reset a platform staff authenticator. If a platform staff member loses theirs:

1. Another **platform owner** verifies the person in person or by video call, against a known phone number.
2. That owner, using the Supabase dashboard (SQL editor) for the right project, and **only after** writing the reason in the incident log:
   - removes the person's factors: `delete from auth.mfa_factors where user_id = '<id>'`;
   - ends their sessions: `delete from auth.sessions where user_id = '<id>'`;
   - inserts an `account_security` row with `mfa_reenrol_required = true`.
3. The person signs in at `/platform/login` and must set up a new authenticator immediately.
4. Record what was done, by whom and why in `docs/PROGRESS.md` (or the incident log once one exists).

If the **only** platform owner is locked out, the Supabase project owner (organisation account) follows step B with a second person present. Keep at least two platform owners once staff exist.
