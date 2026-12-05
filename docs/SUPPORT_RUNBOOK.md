# Support runbook (for the AssetTap operator)

For the person answering pilot support requests. Rules: never ask anyone to send a password, PIN or authenticator secret; never paste real customer data into chat tools; every change you make by SQL is a production change, so follow `docs/DEPLOYMENT.md` and write down what you did and when.

## Who is who
Staff have no accounts (Employee ID + PIN). Managers have Supabase Auth accounts with roles owner, org_admin, facility_manager, viewer. Operators (you) are listed in `platform_admins` and use `/platform`.

## Common requests
| Request | Fix | Where |
| --- | --- | --- |
| Staff forgot PIN or setup code expired | Manager issues a new setup code | Staff page in the app (not a support task) |
| Staff locked out | Manager unlocks | Staff page |
| Many wrong sign-ins alert | Review in Staff page; individual people or places are blocked automatically; staff can still collect and return | Staff page |
| Manager lost phone (authenticator) | Verify identity (call back on a number you already hold, not one in the message). Then delete that person's authenticator so they enrol again: `delete from auth.mfa_factors where user_id = (select id from auth.users where email = '<email>');` | SQL on production, owner approval for the first few cases |
| Manager forgot password | Password reset by email needs the email provider (not connected yet). Until then: create a temporary password in the Supabase dashboard (Authentication, Users), have them change it, record it | Supabase dashboard |
| Add an operator | `insert into public.platform_admins (user_id) values ('<user id>');` the person must also enrol an authenticator | SQL |
| Customer says items are missing from the board | Check History for the item first; the history is complete and cannot be edited | App |
| Customer wants data out or deleted | See "Leaving customers" below; needs the owner's decision | Docs |
| Resident information typed by mistake | Do not copy it anywhere. Tell the owner; fix needs a controlled redaction (see `docs/DATA_RETENTION_REVIEW.md` gap 3) | SQL, owner approval |

## Checks you can always do
- `/platform` overview: plan, counts, last activity per organisation (no personal data).
- Vercel logs: look for server errors around the reported time (logs never contain PINs, tokens or names).
- Supabase advisors (security and performance) after any change.

## Leaving customers
The exported file and the deletion are separate approvals from the customer in writing. Use the organisation export and the controlled delete procedure (migration 20261219; see `docs/DEPLOYMENT.md`). Backups keep deleted data until they expire; say so.

## Escalate to the owner when
Anything touches production data, access controls, billing, or a customer asks for something not listed here.
