# Equipment allocation and the dock interface

Status: written and tested locally on `dev/commercial-programme` (migration `20261230000100_dock_allocation.sql`). **Not applied to staging or production.** This document is the hand-off for whoever builds the physical dock, its electronics and its firmware. The backend described here does not know any vendor, protocol or hardware. It records what was verified and decides what is allowed.

## 1. What this is, in one paragraph

A manager registers phones (number, extension, name) and says who each phone is for: dedicated to a role or a person, or shared in a pool. When a member of staff asks for a phone at a shared tablet, the server picks one, **reserves** it for a short time (30 seconds by default) and tells the tablet which compartment to open. A reservation is only a claim. **Custody (who holds the phone) is written only after the phone is verifiably removed**, by the same collect path that QR scanning uses. Scanning a QR label still works exactly as before; it simply cannot take a phone that is reserved for someone else or set aside for another role.

## 2. Architecture

```
tablet (staff)  ──►  Next.js server  ──►  perform_asset_action (one door, service role)
                                              ├─ reserve_phone / cancel_reservation / begin_return / smart_exit   → _dock_action
                                              └─ collect / return / transfer / fault …                            → _perform_asset_action_core (unchanged rules)
dock gateway    ──►  server ──►  dock_authorise_unlock · dock_record_device_event · dock_confirm_collection
                                 dock_confirm_return · dock_report_hardware_state            (service role only)
manager browser ──►  server actions ──►  dock_* manager functions (re-check permission, validate, audit)
```

- **Permanent asset ids.** A phone's id never changes. Number, extension, name and description are editable columns. Replacing a handset retires the old row (history intact) and creates a new one that inherits the allocation and compartment.
- **No allocation row means "unmanaged".** Existing behaviour is unchanged for any facility that has not configured anything. The tablet only shows "Collect phone" when at least one phone is allocated.
- **Everything is enforced twice.** The server validates input; the database re-checks permission and rules inside `SECURITY DEFINER` functions, and a trigger on the custody table (`_custody_dock_gate`) refuses any custody row for a phone that is out of service, set aside for another role, or reserved by someone else, whoever writes it.
- **Reservation expiry is read from the clock**, never from a job. A claim past its time simply stops counting the next time anyone asks. `dock_sweep` only tidies rows.
- **Serialisation.** Reservation and device functions take a per-facility advisory lock (`assettap:dock:<facility>`) after the sign-in locks, then lock the phone row. Unique partial indexes are the final guard: one live claim per phone and one per person.

## 3. Who can do what

| Action | Who |
| --- | --- |
| Configure phones, roles, pools, bays, settings, temporary assignments, cancel or resolve reservations (`manage_allocation`) | Organisation owner, organisation administrator, facility manager **with a grant for that facility** |
| See Shift Readiness (`view`) | Anyone who can view the facility |
| Ask for a phone, cancel it, return, leaving check | Staff, at an **enrolled tablet in their own facility**, with their PIN |
| Device functions | The server (service role) only. Never a browser, never a signed-in manager |

The platform operator role is deliberately **not** granted phone configuration, to avoid weakening tenant isolation. A job role (RN, PCA, Team Leader…) is a label that decides which phone someone gets. It never grants any permission, and the tables are separate from `memberships`.

## 4. Eligibility rules (what "available" means)

A phone is offered automatically only if **all** are true: status `available` (not checked out, faulty, missing or retired), not out of service, inspection not overdue, no live reservation by anyone, hardware facts (if any have been reported) are not failing, it is in the person's facility, the person is allowed to handle it (guest permissions apply), and the allocation allows this person.

Order of preference: (1) a temporary assignment to this person; (2) a phone dedicated to this person; (3) a phone dedicated to a role they hold as **acting responsibility** now; (4) a phone dedicated to a role they hold as a professional designation. If a person has dedicated phones but none is free, **only an explicitly configured fallback pool** is used; otherwise they are told `dedicated_unavailable`. A person with no dedicated phone uses pools: pools for a role they hold first, then open pools, **chosen at random** among free phones. A phone dedicated or restricted to anyone else is never offered. Nobody configured: `not_configured`. Pool exists but nothing free: `no_phone_available`.

Hardware facts are nullable and "unknown" is never treated as a fault: `present`, `compartment_available`, `door_closed`, `lock_ok`, `dock_online`, `battery_pct`, `hardware_fault`. Per facility, a manager may require docked phones to be reported ready (`require_hardware_ready`) and set a minimum battery.

## 5. Reservation lifecycle

`requested → allocated → reserved → unlock_authorised → unlocked → removed → custody_recorded → relocked`

Statuses: `reserved`, `consumed` (the person collected it), `cancelled`, `expired`, `needs_reconciliation`, `reconciled`. Every step is a row in the append-only `dock_events` table (no update, no delete, no truncate).

- Same idempotency key returns the same reservation. A second request by the same person returns their live reservation rather than a second one.
- `reserve_phone` fails with `already_holding` if the person already holds an allocated phone.
- A person's other live reservation is cancelled automatically if they collect something else.
- Collecting by QR is allowed only for the reservation owner (or if nobody reserved it). Anyone else gets `reserved`.
- Role removed or access ended after reserving: the reservation is cancelled at unlock or collect time (`not_allocated` / `access_ended`). Permissions are **revalidated at every step**, not trusted from reservation time.
- Configuration changes never silently alter a live reservation or active custody: changing allocation, state or compartment of a reserved phone is refused until it is cancelled or ends; a held phone is never moved or retired.

## 6. Staff-facing request and response schema

All through `perform_asset_action` (service role) with the existing ten arguments: `p_action, p_employee_ref, p_pin_hash, p_idempotency_key, p_source_key, p_qr_token, p_kiosk_id, p_asset_id, p_note, p_to_ref`. The PIN is hashed by the server with `PIN_PEPPER`. Dock actions require `p_kiosk_id` (an enrolled tablet in the person's facility).

| `p_action` | Success (`ok: true`) | Notes |
| --- | --- | --- |
| `reserve_phone` | `reservation_id`, `status`, `policy`, `existing`, `expires_at`, `seconds_left`, `asset {id, name, short_code, extension, phone_number}`, `bay {dock_id, dock, bay_no}` or `null` | `p_asset_id` only if the facility allows manual selection |
| `cancel_reservation` | `cancelled: true` | |
| `begin_return` | `holding[]`, `holding_count`, `message` | records `return_started` |
| `smart_exit` | same as `begin_return`, and cancels any unused reservation | records `exit_check` |
| `lookup` (existing) | existing fields plus `reminders[]`, `allocation_enabled`, `reservation` | reminders: items due within `return_reminder_minutes` or overdue |

Failure shape (unchanged): `{ ok: false, code, message }`. New codes: `not_allocated`, `reserved`, `out_of_service`, `dedicated_unavailable`, `no_phone_available`, `not_configured`, `needs_reconciliation`, `already_holding`, `reservation_ended`, `no_reservation`, `busy`, `access_ended`, `manual_selection_off`, `not_available`. Messages are plain English and never show internals.

## 7. Device interface (the part ChatGPT's dock gateway calls)

All functions are `SECURITY DEFINER`, **service role only**, and return `jsonb` `{ ok, … }` or `{ ok:false, code, message }`. The gateway runs on the server side (never in a browser or on the tablet) and must be authenticated to the server by whatever mechanism the hardware team chooses; the backend does not trust a device because it claims an id.

1. `dock_authorise_unlock(p_reservation uuid, p_kiosk uuid)` — Re-checks everything now (staff active, access, allocation, item state, hardware). Only the tablet that made the request may authorise it (`device_not_authorised` otherwise). On success returns `reservation_id, asset_id, bay, expires_at` and records `unlock_authorised`. **Authorising is not collecting.**
2. `dock_record_device_event(p_reservation uuid, p_type text, p_device_ref text, p_detail jsonb)` — `p_type` is `unlocked`, `removed` or `relocked`, in that order. Duplicates are ignored. **Out of order or late events (after expiry, cancellation) move the reservation to `needs_reconciliation`** and tell managers; they never write custody.
3. `dock_confirm_collection(p_reservation uuid, p_device_ref text)` — Needs a recorded `removed` event (`removal_not_verified` otherwise). Runs the **same collect path** staff use (with a deterministic key `dock-collect:<id>`), so it is exactly-once and every existing rule still applies. If the core refuses (for example access ended meanwhile), the reservation goes to `needs_reconciliation` with the code; the phone is never quietly made available again.
4. `dock_confirm_return(p_asset uuid, p_device_ref text, p_identity_ref text, p_presence boolean)` — **Presence alone is not proof.** The device must read an identity from the handset and report it (`p_identity_ref` = the label's QR token or short code). Wrong or unreadable identity records `wrong_item` and does nothing else. On a match it runs the normal return path (key `dock-return:<custody id>`). **Returns always work**, even if the person's access expired or their role changed. If the core cannot complete it, the result carries `needs_reconciliation: true` for a manager.
5. `dock_report_hardware_state(p_asset uuid, p_state jsonb)` — Any subset of `present, compartment_available, door_closed, lock_ok, dock_online, battery_pct, hardware_fault`. Unknown keys are refused. A reported fault or missing phone removes it from automatic allocation; unreported facts never do.
6. `dock_sweep(p_now timestamptz)` — optional housekeeping; also called by the daily job.

Dock, compartment and phone are linked by the manager (`dock_create`, `dock_assign_bay`). One phone per compartment, one compartment per phone, capacity validated separately from the subscription asset limit. **Future multiple docks and bays per facility are already supported by the schema** (many docks per facility, many bays per dock); only the manager screens for large estates remain to be refined.

## 8. Error and exception handling

| Situation | Behaviour |
| --- | --- |
| Hardware status uncertain or out of order | Reservation `needs_reconciliation`, event recorded, manager sees it under "Needs a manager's check", cannot be consumed by anyone else until resolved (`dock_reconcile_resolve` with a reason) |
| Reservation expires with the person still at the tablet | Claim stops counting; phone is allocatable again; the person is told their hold ended |
| Gateway retries | Same inputs give the same result; duplicate device events return `duplicate: true` |
| Internet down | See the emergency procedure below. The backend is not reachable, so nothing here can authorise an unlock; the hardware must have its own fail-safe |

## 9. Emergency access (independent of internet and payment)

This must be solved **in the hardware and in the facility's procedure**, because the backend cannot help when it is unreachable and must never be the only way to get a phone out in an emergency.

1. **Mechanical override.** Every compartment needs a physical key or code override held by the shift's responsible person (for example the After-hours Coordinator or Nurse in Charge). Keys are logged on a paper register.
2. **Offline procedure.** If the dock or internet is down, staff take a phone using the override and write it on the paper register (name, time, phone). When service returns, a manager records the collection through **manual QR collection**, which has always worked and still does.
3. **No payment dependency for getting equipment back.** Returns always work in the backend, even for expired or suspended customers, and a return needs no unlock authorisation from the backend. Whether a *new* collection is allowed for a suspended customer follows the existing billing rules in the collect path. The mechanical override must never depend on either.
4. **Photographed QR codes cannot unlock anything.** A QR label only identifies a phone; unlocking requires an enrolled tablet, a PIN and a live reservation.
5. The facility should test the override monthly and record it.

## 10. What is tested (all local; see `tests/db/dock.test.ts`, `tests/db/concurrency.pg.test.ts`, `tests/unit/dock.test.ts`, `e2e/zz-dock.spec.ts`)

Team Leader gets the dedicated TL phone; RN gets the dedicated RN phone; PCA gets a random pool phone and never a TL or RN phone; scanning a TL or RN phone's QR as a PCA is refused; checked-out, faulty, out-of-service and retired phones are excluded; dedicated unavailable falls back only to an approved pool; no phones available; not configured; acting responsibility and temporary assignment precedence; two or ten people asking for the last phones (real Postgres, separate connections) — exactly as many winners as phones; duplicate and repeated requests are idempotent; reservation timeout is configurable and expiry frees the phone; reservation is not custody; QR scan cannot bypass another person's reservation; role removed after reserving; permissions revalidated at unlock; unauthorised managers, viewers, coordinators, other organisations, anonymous and service-role callers cannot configure anything; extension uniqueness (case-insensitive, per facility); editing keeps id and history; handset replacement keeps history and inherits allocation and bay; compartment uniqueness and moves; configuration cannot touch a reserved or held phone; the authorise → unlocked → removed → confirm flow, early confirm refused, out-of-order and late events reconcile, return identity mismatch, return with access ended; return reminders; leaving check; Shift Readiness; audit of every change; organisation export and delete include the new tables; existing collect and return behaviour unchanged (the full existing suite passes).

## 11. Not done, and what is needed

- Not applied to staging or production. Owner approval needed.
- No physical dock, firmware, electronics or gateway exists. The gateway needs an authentication scheme chosen with the hardware team (device certificate, signed requests or similar); the backend deliberately leaves this open.
- No real device has ever called these functions. The device tests simulate the gateway.
- Return reminders are shown on screen at sign-in (staff have no e-mail address). Push or SMS reminders need a provider decision.
- "Smart Exit" was not defined in the brief. It is implemented as an end-of-shift check: the person signs in, sees what they still hold with its bay, any unused reservation is cancelled, and managers see "left with equipment" on Shift Readiness. Please confirm this is what was intended.
- Hosted-database advisors and a staging rehearsal have not been run for this migration.

## Revised role rules (migration `20261231000100_dock_role_rules.sql`, 6 Dec 2026)

Implemented in the database (and therefore for QR collection, kiosk reservation, hand-overs and any future dock unlock, which all pass the same gates):

- **Random allocation is for PCAs only.** A role carries a `random_pool` flag; only the built-in PCA role has it. Pool phones can be reserved or collected only by someone who holds a flagged role right now (agency staff included, within their access period). A pool phone scanned by anyone else is refused as "set aside for someone else".
- **Everyone else gets assigned phones only.** Order: manager-authorised temporary assignment, phone assigned to the person, phone assigned to a role they hold now (acting responsibility before professional designation). If none is free the person gets `dedicated_unavailable` ("contact your manager") and is never given another phone. The earlier approved-fallback-pool step is removed for everyone; a manager authorises a replacement with a temporary assignment.
- **No assigned phone, not a PCA:** `not_configured` ("ask your manager").
- **Team Leader is an operational responsibility**, held as an acting role with start and end, separate from the professional designation. An EN or RN acting as Team Leader gets the Team Leader phone only during that period.
- **Who can configure:** `manage_allocation` now belongs to `owner` and `facility_manager` only (a facility manager needs a grant for that facility). Organisation administrators, shift coordinators, viewers and staff cannot.
- No phone numbers or extensions are hard-coded anywhere.

Tests: 6 new database tests in `tests/db/dock.test.ts` (permissions, PCA random pool, non-PCA refusal, acting Team Leader and expiry, agency staff, concurrent PCA requests). Existing fallback-pool test rewritten to the new rule. Not yet applied to staging or production.

Still to do in this milestone: dock models and compatibility, per-station allocation, device identity and single-use unlock commands, telemetry freshness, hardware-pending states, return verification, QR bypass block with manager recovery, role selection at registration, bulk-import template, and the remaining tests and documentation sections.

### Dock models (migration `20261231000200_dock_models.sql`)

A dock has a model: `dect` (AssetTap Dock DECT), `android` (AssetTap Dock Android) or the legacy `generic`. A phone has an optional handset type (`dect` or `android`). A trigger on the compartment table refuses to place a phone in a compartment of a typed dock unless its handset type matches, so no code path can mix them. A phone cannot have its type changed while it sits in a dock of the other model. A dock holds 1 to 48 compartments (not six); the database applies this limit and the manager screen should show the same. Several docks of either model may exist in one facility. 3 new database tests. The manager screen does not yet offer the model choice or handset type (app step still to do).
