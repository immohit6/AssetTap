# Draft privacy policy and terms (for a lawyer to review)

> **Superseded 10 Dec 2026.** Fuller drafts, written from what the product stores and does, are in `docs/legal/PRIVACY_POLICY.md` and `docs/legal/TERMS_OF_SERVICE.md`. This older file is kept as history. The checklist of Australian obligations is `docs/AUSTRALIAN_COMPLIANCE.md`.

**These are drafts written from what the product actually does. They are not legal advice and must not be published until a qualified Australian lawyer has reviewed them.** The pages on the website (`/privacy`, `/terms`) still show a "draft placeholder" notice on purpose; replace them only after review. Square brackets are things only you can fill in.

---

## Privacy policy (draft)

**Who we are.** [Company legal name], ABN [ABN] ("AssetTap", "we"). Contact: [privacy email address].

**What AssetTap does.** AssetTap helps workplaces keep track of who has which piece of shared equipment (for example phones, radios and keys) across shifts. It does not store information about residents, patients or clients.

**What we collect.**
- *About staff who use equipment* (provided by their employer, our customer): a display name and an Employee ID; a PIN that is stored only as a one-way scrambled value and never in readable form; and a record of each time they collect or return an item, with the date and time.
- *About managers* (people with a login): name or email address, a scrambled password, and, if set up, the secret for their authenticator app. We also keep a log of the actions managers take in the system, with the manager's email address.
- *Technical information*: the network address and a short-lived record of failed sign-in attempts, kept for security. Error reports, once we use an error-monitoring service, may include technical details about a failure.
- *Alert emails*: the email address of each manager who receives alerts, kept in a queue for up to 90 days after an alert is sent.

**Please do not type resident or patient details** into equipment names or notes. If that happens by mistake, tell us and we will remove it.

**Why we use it.** To run the service for our customer (showing who holds equipment and when it is due back), to keep the service secure, to send alerts managers asked for, and to meet legal obligations.

**Who sees it.** Our customer's authorised managers see their own organisation's data and no one else's; this separation is enforced in the database. Our staff access customer data only when needed to provide support, and that access [is logged / needs the customer's permission: confirm]. Staff using a shared tablet or QR label see only their own sign-in and the items they hold.

**Where it is kept.** In Australia (Sydney) with our database provider Supabase and our hosting provider Vercel. [List any other service provider, such as email delivery and error monitoring, and where they store data.]

**How long we keep it.** [To confirm: equipment history and the manager action log are kept while the customer's account is active and for 12 months after, then deleted within 30 days of a written request or returned as an export.] Failed sign-in records are kept about 30 days. Finished alert emails are deleted after 90 days. Backups keep data for [period set by our database plan] before they expire.

**Removing a person.** An employer can ask us to remove a staff member's name and Employee ID. We replace them with "Former staff member". The record that an item was collected or returned stays, without identifying the person, so the equipment history remains accurate.

**Your rights.** You can ask to see the personal information we hold about you, or to correct it. Staff should first ask their employer, who controls their records; we will help the employer respond. To ask us directly, contact [privacy email]. If you are not satisfied, you can complain to the Office of the Australian Information Commissioner (oaic.gov.au).

**Security.** Passwords and PINs are stored scrambled. Managers who can change who has access must use a second sign-in step. Every table of customer data is protected so one customer cannot read another's. Equipment history and the manager action log can be added to but not changed or deleted. No system is perfectly secure; if there is a breach likely to cause serious harm we will tell affected customers and the regulator as the law requires.

**Changes.** We will post changes here and tell customers of significant ones.

---

## Terms of service (draft)

**1. The service.** AssetTap is a web service for tracking shared workplace equipment. [Company] provides it to the organisation that signs up (the "Customer").

**2. Accounts.** The Customer is responsible for its managers' accounts, for keeping logins and authenticator apps secure, and for what its staff do with the service. Managers who can change who has access must use two-step sign-in.

**3. Customer data.** The Customer owns its data. We use it only to provide the service. The Customer is responsible for having the right to give us its staff's details, and for telling its staff how the system works. The Customer agrees not to enter resident, patient or client information.

**4. Acceptable use.** No attempts to access another customer's data, to disrupt the service, or to use it for unlawful purposes.

**5. Availability and support.** [To decide: target availability, support hours and response times.] During any pilot, the service is provided as-is, without a service-level commitment, and may change or pause with reasonable notice.

**6. Pilot.** [Pilot start and end dates; whether free; what happens to data at the end.]

**7. Fees.** [Free during the pilot. After it: plans and prices as agreed in writing, charged through our payment provider; GST included or extra: to decide.] Staff collecting and returning equipment is never blocked because of a billing problem.

**8. Our responsibility.** The service helps record who has equipment; it is not a safety-critical system. To the extent the law allows, [liability cap and exclusions: lawyer to draft]. Nothing here limits rights the Customer has under Australian Consumer Law that cannot be excluded.

**9. Ending.** Either side can end the agreement with [notice period]. On ending, we will return or delete the Customer's data as in the Privacy Policy.

**10. Law.** [Governing law: for example the law of New South Wales, and its courts.]

---

## Open points for you and the lawyer

1. Company name, ABN, contact email, governing law.
2. Whether staff data makes AssetTap a processor for the Customer, and what a data processing clause should say.
3. Retention periods and the manager-email-in-audit-log question (see `docs/DATA_RETENTION_REVIEW.md`).
4. Service providers to name (email, error monitoring, payments) and where they store data.
5. Liability cap, availability promises and the pilot terms.
6. Whether aged-care customers need anything extra in the agreement.
