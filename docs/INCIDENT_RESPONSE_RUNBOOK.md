# Incident response runbook

This is an operating guide, not legal advice. Privacy and legal questions go to a professional (see "Data breach").

## Roles
One person decides (the owner). Write down times as you go. Do not discuss details in public channels.

## Severity
| Level | Example | Response |
| --- | --- | --- |
| 1 | Data exposed to the wrong people; ledger tampering; stolen operator login | Start now. Contain first |
| 2 | Site or database down; returns failing | Start now |
| 3 | A feature broken for some customers | Same day |
| 4 | Cosmetic | Normal work |

## First 30 minutes
1. **Note the time** and what you saw.
2. **Contain** using the Emergency page (needs your authenticator code): sign all managers out (stolen logins), maintenance mode (corrupt data), optional features off (a feature misbehaving), pause sign-ups (abuse), suspend one customer.
3. Staff returns keep working through all of these. Tell customers that staff can still scan and return.
4. **Preserve evidence**: do not delete anything. Audit history, the append-only ledgers and the emergency change list record what happened and cannot be edited.
5. **Rotate secrets if exposed** (Supabase keys, Stripe, `PIN_PEPPER`; `PIN_PEPPER` rotation needs a planned staff PIN reset, so do it deliberately).

## Investigate
- Audit history (`/platform/audit`): what operators did and when.
- System health and Daily job pages.
- Supabase logs (Dashboard, Logs) and Vercel logs.
- Which organisations were touched: the organisation page shows its audit trail.

## Customer communication
Say what happened, what data was involved, what you have done, what they should do, and when you will update them. Never guess; say "we do not yet know".

## Data breach (assessment for professional review)

AssetTap stores no resident information. It holds staff names and Employee IDs, manager e-mail addresses, hashed PINs, equipment history and notes (which the product asks users not to fill with personal details).

Under the Australian Notifiable Data Breaches scheme, a breach must be notified when personal information is involved, **serious harm is likely**, and remedial action has not removed the likelihood. A suspected breach must be assessed within **30 days**; act much sooner.

Assessment checklist to hand to a privacy lawyer or adviser:
1. What happened, when, how found, still ongoing?
2. Which data (names, e-mails, hashed PINs, notes, evidence photos)? Which organisations?
3. How many people? Who got access?
4. Was it encrypted or hashed? (PINs are hashed with a server secret; e-mails are not.)
5. What containment has been done?
6. Likely harm to each group.
7. Who must be told: affected people, the Office of the Australian Information Commissioner, customers (who may have their own duties).

**Whether to notify is a legal decision for the owner with professional advice.** Nothing in the app sends a breach notice automatically.

## After
Write a short review: timeline, cause, what worked, what to change. Add tests or checks so it cannot repeat. Record significant decisions in `docs/DECISION_LOG.md`.

## Rehearsal
Once a quarter, run: Emergency page switch on and off for each control with a test reason; run `scripts/restore-rehearsal.mjs`; check the audit entries appear. The automated tests (`tests/db/emergency-controls.test.ts`) prove returns still work with every switch on.
