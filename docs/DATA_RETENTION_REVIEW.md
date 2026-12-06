# Data retention and deletion review (3 Dec 2026)

Written from the code and the database as they are, not from intentions. It is an engineering review, **not legal advice**. Items that need your decision are marked **[Decision]**; items for a lawyer are marked **[Lawyer]**.

## What AssetTap stores, and where

All hosted data is in Supabase Sydney (Postgres 17) and the app runs on Vercel function region `syd1`. No resident information is stored by design (guidance text says so; free-text notes are not machine-checked, see gap 3).

| Data | Table | Personal? | How long it is kept today |
| --- | --- | --- | --- |
| Staff display name | `staff` | Yes | Until anonymised (see "Removing a person") |
| Employee ID | `people` | Yes (identifier) | Until anonymised |
| PIN hash, setup-code hash | `people` | Credential (hashed with a server secret; PIN never stored) | Until reset or anonymised |
| Badge hash (optional NFC card or fob) | `people` | Credential (hashed with a server secret; the badge number is never stored; never exported) | Until the badge is removed or the person is anonymised |
| Who collected/returned what, and when | `asset_events`, `custody` | Yes (pseudonymous: a staff id) | **Forever** (append-only by design) |
| Manager actions | `audit_log` | Yes (actor id and **actor email**) | **Forever** (append-only) |
| Inspection results and notes | `maintenance_records` | Possibly (who did it; free-text note) | **Forever** (append-only) |
| Manager accounts | Supabase Auth `auth.users`, `memberships` | Yes (email, password hash, authenticator secret) | Until the account is deleted in Supabase |
| Alert queue | `notification_outbox` | Yes (**recipient email**) | Sent/failed rows are now removed after 90 days (new, migration 20261216); pending rows are kept |
| Failed sign-in attempts | `pin_attempts` | Yes (Employee ID tried, source) | 30 days, removed opportunistically when people use the system |
| Shifts, facility settings, kiosks, assets | various | No | Until removed |

Staff names are **not** written into the permanent history: it keeps a staff id, and names are joined in when shown (M2.4). That is what makes anonymising possible without breaking the record.

## What exists for deletion

- **Anonymise a person** (`anonymise_staff`): requires the person to be deactivated everywhere first; replaces their name with "Former staff member", clears Employee ID, PIN and setup hashes, redacts their name from audit text and saved responses, and deletes their failed-attempt rows. The equipment history stays complete. It is audited. Tested.
- **Alert queue purge** (new): 90 days after an alert finishes, its row (and the recipient email in it) is deleted by the scheduled job.
- **Failed sign-in attempts**: 30-day purge.

## Gaps found (honest list)

1. **(Built in migration 20261219: export and controlled delete of an organisation by an operator; manager accounts still removed separately in the Supabase dashboard.)** Original finding: **No way to delete a whole organisation or manager account in the product.** Offboarding a customer means manual work in the database, and the append-only history tables would have to be handled by a controlled procedure. **[Decision]** build a proper "export, then delete organisation" procedure before the first customer who might leave (I recommend yes; it needs to be tested against the append-only rules).
2. **Manager emails stay in `audit_log.actor_email` forever**, even after the manager's account is removed. Needed for accountability, but it is personal data. **[Lawyer]** whether that is acceptable with a stated retention period; **[Decision]** option to replace with a pseudonym when the person asks.
3. **(Built in migration 20261221: a manager can remove one history or inspection note; the record stays, the text becomes "Note removed for privacy", audited without repeating the text. The warning text and a pattern check are still open.)** Original finding: **Free-text notes** (equipment notes, inspection notes) live in append-only tables and cannot be edited. The screens tell managers not to enter resident details, but nothing checks. If a resident's name were typed in, the only fix is a database-level correction. Mitigations I can build: stronger warning, a simple pattern check for obvious names or numbers, and a controlled redaction procedure for notes (like the existing one for names).
4. **No retention limit on the permanent history.** Equipment custody history is kept for the life of the account. **[Decision]** proposed default below.
5. **Backups.** Deleted or anonymised data remains in database backups until they roll off (production has none yet; paid plans keep them for a fixed period). The privacy policy must say so. **[Lawyer]**.
6. **(Fixed in migration 20261219: the daily job now purges them.)** Original finding: **Failed-attempt purge is opportunistic** (runs when staff use the system), so on a quiet system old rows could linger. Low risk (hashed secret is not stored; Employee ID only). I can move it into the daily job.
7. **Sentry and email provider** (not yet connected) will become sub-processors holding some personal data (error traces, recipient emails). They must be chosen with data location and retention in mind and listed in the privacy policy.
8. **Aged-care context.** Because the product is sold into residential aged care, customers will ask whether any resident data is touched. The honest answer today: none is stored, and notes are the one place a mistake could put some there (gap 3).

## Proposed defaults **[Decision]**

| Data | Proposal |
| --- | --- |
| Equipment history and audit log | Kept while the customer is active, plus 12 months after the agreement ends; then the organisation's data is deleted (or returned as an export) within 30 days of a written request after that. |
| Staff personal details (name, Employee ID) | Removed within 30 days of the employer asking, using "anonymise"; history stays. |
| Manager accounts | Deleted at the customer's request; audit rows keep the id, and the email is pseudonymised on request. |
| Alert queue | 90 days after sending (already built). |
| Failed sign-in attempts | 30 days (already built). |
| Backups | Whatever the paid plan keeps; state it in the policy. |

## Questions for a lawyer **[Lawyer]**

1. Whether and how the Privacy Act 1988 and the Australian Privacy Principles apply to AssetTap (as a service provider handling an employer's staff data), including any small-business position, and notifiable data breach duties.
2. Who is the data controller for staff data, and what the customer agreement must say about processing roles.
3. Whether keeping manager emails in the audit log after account removal is acceptable.
4. Overseas sub-processors (support tooling, email, error monitoring): what must be disclosed.
5. Whether aged-care customers will need anything extra (for example in their own privacy and records obligations) before they can sign.

## What changed in the code because of this review

- Migration `20261216000100_outbox_retention.sql`: `purge_old_notifications` (service role only, minimum window 7 days, 1,000 rows a run), called by the scheduled job. Four database tests.
- Nothing else: gaps 1 to 7 are listed for your decision rather than built on a guess.
