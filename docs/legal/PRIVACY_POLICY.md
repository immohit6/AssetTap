# AssetTap Privacy Policy

**Version:** 1.0 DRAFT (10 December 2026) · **Effective date:** [date it is published]

> **Status: draft for the owner's and a lawyer's review. Not legal advice. Do not publish until every `[square bracket]` is filled in or removed.** It was written from what the product actually stores (see `docs/DATA_RETENTION_REVIEW.md`), not from a template. Anything marked **[confirm]** is a fact only the owner can check.

## 1. Who we are

[Company legal name] (ABN [ABN]) ("**AssetTap**", "**we**", "**us**") provides AssetTap, a web service that helps workplaces keep track of who has which piece of shared equipment (for example phones, radios, keys and tablets) across shifts.

You can contact us about privacy at **[privacy email address]** or **[postal address]**.

We handle personal information in line with the *Privacy Act 1988* (Cth) and the Australian Privacy Principles (APPs). [Lawyer to confirm whether AssetTap is bound by the Act, for example because of turnover, or chooses to comply voluntarily. We say in this policy that we follow the APPs either way.]

## 2. Two kinds of people, and who is responsible

- **Our customers** are organisations such as aged care providers ("**Customer**"). A Customer decides who uses AssetTap, which staff are added, and what is recorded. For information about a Customer's staff, **the Customer is the organisation that collected it from you and that you should ask first.** We hold and process that information for the Customer to provide the service.
- **People who use AssetTap**: managers (who have a login) and staff (who sign in with an Employee ID and PIN, a passkey, or a badge).

This policy explains what we do with personal information. Your employer may also have its own privacy policy.

## 3. What we collect

**Staff who collect and return equipment** (provided by their employer, or by you when you sign in):

- a display name and an Employee ID;
- a PIN, a one-time setup code and, if used, an NFC badge. **We store only a one-way scrambled version (a "hash"). We never store the PIN or the badge number in readable form.**
- if you choose to add a **passkey**: the *public* part of the passkey, a name for your phone (for example "My phone") and when it was last used. **The private key and your fingerprint or face data stay on your phone. We never receive or store them.**
- a record of each time you collect, return, hand over or report a fault on an item, with the date and time;
- for guest or agency staff: the agency name and the access dates your employer sets.

**Managers and account owners:**

- name (if given) and email address, a scrambled password and, if set up, the secret for your authenticator app (used for the second sign-in step);
- a log of the actions you take in AssetTap (for example adding a staff member or resetting a PIN), including your email address;
- your organisation's billing contact details.

**Payments.** Payments are processed by Stripe. **Card details go directly to Stripe. AssetTap does not see or store card numbers.** We keep a customer reference, plan, invoice and payment status from Stripe.

**Technical information.** The network address (or a scrambled form of it) and the Employee ID entered on failed sign-in attempts, kept briefly for security; basic error details when something fails. We use cookies only to keep you signed in and remember choices like your facility; **we do not use advertising or analytics cookies or trackers [confirm before publishing]**.

**Photos and notes.** Managers and staff may add notes, and managers may attach photos as evidence of an equipment inspection. **Please do not photograph or type the names or details of residents, patients or clients, and avoid showing faces.** AssetTap is not designed to hold that information. If it is added by mistake, tell the Customer or us and we will help remove it.

**Sensitive information.** AssetTap does not ask for health, biometric, racial, political or other sensitive information. Biometric checks for passkeys are done by your phone and never reach us.

## 4. How we collect it

Mostly from the Customer (who adds staff and equipment), from you when you sign in or use a label or shared tablet, from your use of the service, and from Stripe about payments. We do not buy personal information or collect it from social media.

## 5. Why we use it

- to run the service for the Customer: show who holds equipment and when it is due back, show overdue and missing items, and keep the history;
- to keep the service and your account secure, for example by limiting sign-in attempts and recording manager actions;
- to send **service messages**: sign-in and password emails, alerts a manager asked for (overdue equipment, faults, inspection reminders), and notices about billing or changes to the service;
- to bill the Customer and meet tax and accounting law;
- to support the Customer, fix problems, and improve reliability; and
- to meet legal obligations and respond to lawful requests.

We **do not sell** personal information. We do not use it for advertising. We do not make automated decisions that significantly affect a person's rights or interests. [confirm]

We will send marketing email only to people who have agreed to receive it, with an easy way to stop. [None is sent today; confirm.]

## 6. Who we share it with

- **The Customer.** Its authorised managers can see its staff records and history. They cannot see any other customer's data; this separation is enforced in the database.
- **Service providers who help us run AssetTap**, who may handle personal information only to provide their service to us:

| Provider | What for | Where data is held |
| --- | --- | --- |
| Supabase | Database, sign-in and file storage | Sydney, Australia |
| Vercel | Website and application hosting | Application runs in Sydney; [Vercel's global network may cache or route requests outside Australia: confirm] |
| Stripe | Payments and invoices | [Stripe Payments Australia Pty Ltd; Stripe may process data overseas, including in the United States: confirm] |
| [Email delivery provider] | Sending sign-up, alert and billing emails | [location: confirm] |
| [Error monitoring provider, if used] | Finding and fixing faults | [location: confirm] |

- **Authorities or advisers** where the law requires, or to protect rights and safety, and our professional advisers under confidentiality.
- **A buyer**, if the business is sold, on the same privacy terms.

**Overseas.** Most data stays in Australia. Some providers above may process limited data (for example payment information, emails and error details) outside Australia. Before disclosing information overseas we take reasonable steps to make sure the recipient protects it consistently with the APPs. [Lawyer to confirm wording and list countries.]

## 7. How long we keep it

| Information | How long |
| --- | --- |
| Equipment history, manager action log, inspection records | While the Customer's account is active and for [12 months] after the agreement ends; these records are append-only by design so they stay accurate |
| Staff name and Employee ID | Until the Customer asks us to remove them (see section 9) |
| PIN, setup code and badge hashes, passkeys | Until reset, removed, or the person leaves; passkeys are switched off automatically when a PIN is reset or a person is no longer active staff |
| Failed sign-in records | About 30 days |
| Finished alert emails (including the recipient's email address) | 90 days after sending |
| Billing and tax records | [7 years: confirm with accountant; Australian tax law generally requires 5 years] |
| Backups | Until they expire under our database plan [period: confirm]; deleted or removed data may remain in backups until then |

When we no longer need information, we delete it or remove what identifies a person.

## 8. Security

Passwords and PINs are stored scrambled. Managers who can change who has access must use a second sign-in step. Passkeys use industry-standard public-key cryptography. Each customer's data is separated from every other customer's. Equipment history and the manager action log can be added to but not altered or deleted. Data is encrypted when it travels and when stored by our providers [confirm]. We limit who at AssetTap can see Customer data and record when they do [confirm].

No system is perfectly secure. If a data breach is likely to cause serious harm, we will notify affected Customers (and, where we are responsible, the individuals and the Office of the Australian Information Commissioner) as the Notifiable Data Breaches scheme requires.

## 9. Your rights

You can ask to **see** personal information we hold about you, **correct** it, or ask us to **remove** it.

- **Staff:** please ask your employer (the Customer) first, because it controls your records. It can ask us to help, and we will respond to the Customer promptly [within 30 days].
- **Removing a person.** On the Customer's request we replace the person's name and Employee ID with "Former staff member" and clear their PIN and passkeys. The fact that an item was collected or returned stays, without identifying the person, so the equipment history remains accurate.
- **Passkeys.** You can remove your own passkeys at any time, and your manager can switch them off if a phone is lost. You can always use your Employee ID and PIN instead.
- **Managers:** contact us at [privacy email]. We will respond within [30 days]. We may need to confirm who you are.

## 10. Complaints

Contact us first at [privacy email] and we will respond within [30 days]. If you are not satisfied, you can complain to the **Office of the Australian Information Commissioner**: oaic.gov.au, 1300 363 992.

## 11. Changes

We will post changes here and tell Customers about significant ones before they take effect. The version and effective date are at the top.
