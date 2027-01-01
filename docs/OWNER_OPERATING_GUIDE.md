# Owner operating guide

For the platform owner (non-technical). Your portal is at `/platform` on the app. You need your login and your authenticator app. Every action that changes something asks for a fresh authenticator code and a short reason, and is recorded in **Audit history**.

## Daily (5 minutes)
1. Open **System health**. Green means fine. Amber means look. Red means act now. Anything marked **Not configured** is *not being watched*; connect it (see `FINAL_OWNER_ACTIONS.md`).
2. Open **Daily job**: it should have run in the last 36 hours.
3. Open **Billing health**: look for customers whose payment status differs from Stripe.

## Weekly
- **Pilots**: who is active, who is going quiet.
- **Audit history**: skim for anything you did not expect.
- Check Supabase backups are present (until automated).
- Check the customer support inbox.

## Common jobs
| I want to | Go to |
| --- | --- |
| See a customer, their plan, notes and access | Organisations, then the customer |
| Change a plan or price | Billing and pricing, Plans (prices apply to future subscribers; existing customers keep theirs until changed) |
| Switch one feature off for everyone | Features, change state, give a reason |
| Give or block one feature for one customer | Customer page, Overrides (allow or deny, optionally for N days) |
| Add a temporary extra for a facility | Extra access |
| Suspend a customer who has not paid | Customer page, Suspend (returns still work for them) |
| Run a pilot | Pilots |

## Emergencies
Open **Emergency** (`/platform/emergency`). Pick the smallest control that solves it: Pause new sign-ups (abuse), Switch optional features off (a feature misbehaving), Maintenance mode (data problem or serious fault), Sign all managers out (suspected stolen login). **Staff can always scan, collect and return.** Switch each back off when done. Then follow `INCIDENT_RESPONSE_RUNBOOK.md`.

## Rules to keep
- Never paste keys or passwords into chat. Use the secure form or the provider's dashboard.
- Never use real resident or staff details in tests.
- Do not change prices for a customer without telling them.
- Your authenticator codes are personal; if you lose your phone use the MFA recovery process in `RUNBOOK_MFA_RECOVERY.md`.

## Where things are written down
Health: `SYSTEM_HEALTH_GUIDE.md`. Recovery: `DISASTER_RECOVERY_PLAN.md`. Launch steps: `PRODUCTION_ACTIVATION_PLAYBOOK.md`. Everything you must do or decide: `FINAL_OWNER_ACTIONS.md`.
