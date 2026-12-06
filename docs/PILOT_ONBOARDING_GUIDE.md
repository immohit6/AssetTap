# Pilot onboarding kit (first aged-care facility)

Companion to `PILOT_GUIDE.md` (the manager's plain-English guide, which stays as written) and `SUPPORT_RUNBOOK.md`. **Use fictional data until Gate 2 is approved.** No resident or patient information anywhere: names of equipment and notes must not contain it.

## 1. Pilot design
- Scope: one facility, **5 to 20 shared items** (for example 4-8 shared phones, a few radios, keys), agreed with the customer.
- Length: 4 weeks, with a check-in at the end of weeks 1 and 2.
- Software-only. No physical docks are part of the pilot.
- Service is as-is: the facility keeps its usual backup tracking until it is comfortable.

## 2. Facility set-up checklist
1. Owner account created and MFA enrolled (authenticator app).
2. Facility name and time zone checked.
3. Shift times and return grace entered (Settings).
4. Equipment added (one by one, or the spreadsheet on the Assets import page: use its template).
5. Labels printed and stuck on (Labels page: use A4 label stock, test-scan every label with a phone).
6. Staff added (Staff import page: use its template; include job role if known) and each given a setup code.
7. Professional designations set (Equipment allocation, then Hardware: designation). Acting responsibilities always have an end date (max 90 days).
8. Phones: set handset type, decide dedicated vs shared pool, turn on "phones must be set up" once the list is complete.
9. Dry run with two staff and one manager, then go live.

## 3. Short guides (hand out as one page each)
- **Staff collect/return:** scan the label (or use the tablet), enter Employee ID and PIN, confirm. Return the same way, any time. Returns always work. Under ten seconds.
- **Manager dashboard:** the Board shows who has what and what is overdue; Shift Readiness lists missing or unset-up phones before a shift.
- **Faults:** staff report from the item page; manager marks resolved. **Missing:** manager marks missing; if found, Recover. Items past the facility's auto-missing days are flagged automatically.
- **Agency staff:** manager adds a guest with an end date and the equipment they may use; access ends automatically; the manager sees expiry alerts. Alerts are by the daily job: do not rely on them as immediate.
- **Emergency contingency (power cut, tablet down, dock cannot confirm):** manager uses emergency custody or return on the Hardware page with a reason; paper log as backup; record afterwards.
- **Support:** the contact details to be inserted by the owner before the pilot (OWNER_ACTIONS). Hours and response commitments are **not yet defined**.

## 4. Pilot measures (weekly, from the app plus a short survey)
Collection and return completion rate (returns within due time / collections), missing incidents, overdue count, staff adoption (staff who used it / staff rostered), manager time saved (self-reported minutes per shift before and after), support requests, usability problems, system errors (Vercel/Supabase logs).

## 5. Feedback questionnaire (5 minutes)
1. How many seconds does collecting a phone take now? 2. Was anything confusing? (free text) 3. Did you ever take equipment without recording it? Why? 4. How did you find your PIN/badge? 5. What did the manager dashboard miss? 6. Would you keep using it? 7. What would you pay per facility per month? (do not quote proposed prices)

## 6. Go/no-go for starting
Gate 2 approved; backups confirmed; MFA enrolled; support contact printed; fictional-data dry run passed.
