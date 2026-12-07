# Stage 8: deferred work, scoped (7 Dec 2026)

Stage 8 was defined in `docs/STAGE0_AUDIT.md` as "Deferred: nothing built; interfaces kept; separate approvals". It has no feature list of its own, so this document collects everything that was deferred or left over during Stages 1 to 7, says what exists today, and recommends an order. **Nothing here is built.** Items marked **needs owner decision** change who can see or do something, cost money, or depend on an outside service.

## A. Deferred by the original brief (already partly built; do not extend without a decision)
| Item | Exists today | Why it waits |
| --- | --- | --- |
| NFC staff sign-in (badges) | Built, on staging, catalogue state `available` (D-047 to D-050) | Hardware choice and field testing with real badges |
| Equipment dock (electronic locking, dock detection) | Backend built, catalogue state `pilot`; physical dock, firmware and gateway not started | Needs the hardware owner (ChatGPT's workstream per `docs/DOCK_ALLOCATION_INTERFACE.md`) |
| Advanced analytics | Catalogue state `development`; the operations and all-facilities reports (D-072, D-073) cover counts only | Needs a clear question from customers first |

## B. Gaps left by Stages 5 to 7 (small, safe, no new access rules)
| # | Item | Value | Effort | Needs owner decision? |
| --- | --- | --- | --- | --- |
| 1 | Per-person on/off for task, handover and quarantine alerts | High: stops alert fatigue | Small (one table, one page) | No |
| 2 | Editable wording for the task and quarantine e-mails (reuse the notification template overrides) | Medium | Small | No |
| 3 | Warranty-expiry e-mail (30 days before) | Medium | Small | No |
| 4 | Staff choose severity when reporting a fault, which suggests a quarantine | Medium | Medium (staff screens and a rule) | No, but it changes the staff flow; test on a tablet first |
| 5 | One combined "Inspections and tasks" menu entry | Low | Small | No |
| 6 | Report extras: filters by item or plan, charts, PDF export | Medium | Medium | No |
| 7 | Phone layout: the orange "Fault reported" notice cards cover the top of the screen until dismissed | Medium | Small | No |
| 8 | A manager screen listing who completed which task (the data is already recorded) | Medium | Small | **Yes**: it shows individual staff activity, so decide who may see it |

## C. Needs an owner decision before any work
| Item | Why |
| --- | --- |
| Owner "break-glass" access to detailed records across facilities, audited with a stated purpose | Changes access control (audit, Stage 7) |
| (BUILT, see D-074; owner still chooses the split) Plan gating for the new features (tasks, quarantine, operations report, service and calibration, all-facilities report) | New features are currently recorded in the catalogue only as notes, not enforced by plan; gating changes what each plan includes and what customers pay for |
| E-mail provider and delivery frequency | Alerts are only queued and delivered by a daily job; no provider is connected (`docs/EMAIL_SETUP.md`). Costs money and needs an account |
| Stripe test prices published, then live payments | Money; owner approval required by project rules |
| Rotate the production `PIN_PEPPER` | Production change, needs the owner |
| Badge or NFC sign-in for staff tasks, photos on tasks | New staff-facing security and storage questions |

## Recommended order
1. **Before any new feature:** click through Stages 2 to 7 on `https://assettap-staging.vercel.app`, then review and merge #16 onward in order. More unseen features make that review harder.
2. **Then B1, B7, B2, B3** (small, no decisions, reduce noise and polish what customers see first).
3. **Then C: e-mail provider**, because several features (alerts, warranty e-mails) do nothing useful until e-mail is delivered promptly.
4. **Then C: plan gating**, once you have decided what each plan includes.
5. **Then B4, B6, B8** once real users have used the staff and report screens.
6. **A and break-glass access last**, each as its own approved project.
