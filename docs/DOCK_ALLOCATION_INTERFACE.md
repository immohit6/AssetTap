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

---

# Hardening milestone (6 Dec 2026): device identity, telemetry, safe reservations, stations, roles

Migrations `20261231000300` to `20261231000600`. All are **local and on the branch only**; none is applied to staging or production. Everything here is software. **Nothing in this section has been run against real dock hardware.** The physical dock, controller, firmware and the wire protocol belong to ChatGPT's hardware workstream; this document is the contract the software side already enforces.

## A. Implemented software versus planned hardware

| Area | Implemented in the database (tested with simulated events) | Planned / needs hardware or owner decisions |
| --- | --- | --- |
| Role recognition | Roles come from Employee ID + PIN or badge + PIN sign-in; managers set designation and acting roles | None |
| Dock models | `dect` / `android` / `generic` per dock, handset type per phone, DB refuses mixing | Real model and compatibility catalogue from hardware design |
| Controller identity | Registered, revocable identity per dock, hashed secret, rising counter, own-dock scope | Transport, key storage on the controller, gateway process |
| Unlock commands | Short-lived, single-use, bound to controller + compartment + phone + reservation | How the command reaches the lock, local presence check |
| Telemetry | Fresh / stale / unknown / offline / sensor fault / door-lock fault / not present, configurable window | Which sensors exist and how often they report |
| Reservations | Held for a manager once an unlock may have run | Automatic reconciliation from richer hardware status |
| Return | Identity + presence + door closed + relocked + fresh report | The sensors that supply those facts |
| Manual QR bypass | Refused for secured phones | None |
| Emergency custody | Manager workflow, audited | A mechanical override and a paper log during power or network failure (hardware and procedure) |
| Notifications | On-screen reminders only | SMS, push, handset messaging (see section K) |

## B. Role recognition and who may configure

- Staff never choose their profession. After sign-in, `_staff_roles_now` supplies the roles that apply right now: the **professional designation** (`primary`) and any **acting responsibility** (`acting`, with a start and a compulsory end up to 90 days). Employment category (`permanent`, `agency`, `temporary`, `new_starter`) and admin permissions (membership roles) are separate tables and never mix with these.
- Random phone allocation is for roles flagged `random_pool` (the default PCA role) only. Everyone else is given an assigned phone. If it is unavailable they are told to contact their manager and no other phone is allocated. A manager may authorise a temporary replacement (`dock_temp_assign`).
- A person with no required role configured is refused (`not_configured`: "ask your manager").
- Only **Owners** and **Facility Managers granted that facility** hold `manage_allocation`. `org_admin` no longer does (migration `20261231000100`). Shift coordinators, team leaders (an operational role) and agency staff have no configuration rights. Every configuration function calls `_dock_fac`, which calls `_require_permission`.
- Functions: `dock_staff_designation_set` (replaces the designation in one audited step), `dock_staff_acting_set` (start and end), `dock_staff_role_assign` / `dock_staff_role_remove`, `dock_role_save` (custom roles).
- Staff have no function to change roles: the staff door (`perform_asset_action`) has no role parameter, and the manager functions are not granted to `anon` or `service_role`. Tested.

## C. Bulk import of roles

Template: `/manage/staff/import/roles-template` (columns: Employee ID, Name, Professional designation, Employment category, Operational role, Acting until, Facility). `lib/staff-roles-import.ts` reads the file; the database decides.

- `dock_staff_import_preview(facility, rows)` changes nothing and reports each row as `new`, `existing_no_role`, `unchanged`, `conflict_existing_role`, `duplicate_in_file`, `error` (missing data, unrecognised role, bad date) or `use_guest_registration` (agency, temporary, new starter need an access period).
- `dock_staff_import_apply_roles(facility, rows)` only **adds** a designation where a person has none. It never overwrites an existing designation or acting role; those rows come back as `not_changed`. People who do not exist yet come back as `create_first`.
- Role names match by key, label, label without brackets, or the bracketed abbreviation (`EN`, `RN`).
- **Not built yet:** the import screens and server actions, a role choice on the add-staff form, and checking the Facility column against the selected facility.

## D. Dock models and compatibility

`docks.model` is `dect`, `android` or `generic` (legacy). `assets.handset_type` is `dect` or `android`. A before-insert/update trigger on `dock_bays` refuses a phone of the wrong type or from another facility, so the rule holds whatever calls it. `dock_create(facility, name, capacity, model)` accepts 1 to 48 compartments (not fixed at six). Several docks of either type may exist at one facility. The manager screens do not yet offer the model and type choice.

## E. Device identity contract (what a controller must be and do)

1. **Identity.** One live controller per dock (`dock_controllers`), created by a manager through `dock_controller_register(dock, label)`. It is bound to the dock's organisation and facility. The returned **secret is shown once**; only its SHA-256 is stored.
2. **Authentication.** Every message carries: controller id, `sha256(secret)` (the gateway computes the hash; the controller keeps the secret), and a **counter that must be higher than the last accepted one**. A wrong secret, revoked controller, unknown id, or a repeated or lower counter is refused with the same answer (`device_not_authorised`), revealing nothing.
3. **No database credentials.** The controller never holds a Supabase key. A gateway on the server, using the server-only service role, forwards messages to the `dock_ctl_*` functions. `service_role` can call only the functions listed in section H.
4. **Scope.** A controller may only act for phones in compartments of its own dock (`wrong_controller` otherwise) and only on commands issued to it.
5. **Secure channel.** The transport (for example mutual TLS or a signed envelope) is a hardware and gateway decision and is **not** chosen here. Whatever is chosen must deliver the five items above.
6. **Revocation.** `dock_controller_revoke(controller, reason)` stops it at once and voids its unused commands. A replacement can then be registered.
7. **Older functions.** `dock_authorise_unlock`, `dock_record_device_event`, `dock_confirm_collection` and `dock_confirm_return` still serve docks with **no** controller (simulation, software-only) and answer `controller_required` for a controlled dock.

## F. Unlock commands, ordering and exactly-once custody

`dock_ctl_authorise_unlock(controller, hash, counter, reservation, kiosk, ttl_seconds)`:
- ttl 5 to 60 seconds (default 20); the command is single-use (`dock_unlock_commands`, only `used_at` may change, never deleted).
- Re-checks, under the facility lock: the controller owns the phone's dock, the reservation is live and unexpired, the kiosk is the enrolled one for that reservation, the person is still allowed (access period, allocation, equipment permission), the phone is available, and **telemetry is fresh** (section G).
- A photographed QR code cannot create a command: only a registered controller can, and only for a live reservation from an enrolled kiosk.

Event order enforced by `dock_ctl_event(controller, hash, counter, command, type)`: `unlocked` (needs a live unused command) → `removed` → `relocked`. A duplicate `unlocked` is acknowledged without effect (`duplicate`); later events before `unlocked` give `out_of_order`; an expired command gives `command_expired`. `dock_ctl_confirm_collection` records custody **once**, only after a verified `removed` event, through the same code staff use; repeating it changes nothing.

## G. Telemetry freshness and the contingency

`_telemetry_status(phone)` (only for phones in a dock with a live controller): `fresh`, `stale`, `unknown`, `offline`, `sensor_fault`, `door_lock_fault`, `not_present`. The window is `facilities.telemetry_fresh_seconds` (15 to 3600, default 120), set by `dock_telemetry_settings_set`; managers read `dock_telemetry(facility)`.

- A secured phone that is not `fresh` is **not** offered by automatic allocation and **cannot** be unlocked automatically. The kiosk answer is `telemetry_not_ready` with `contingency: true` ("ask your manager to give you the phone"). The reservation is kept; a `telemetry_blocked` event is logged.
- **Software-only QR tracking needs no telemetry.** Phones that are not in a controlled dock are judged exactly as before.

## H. Controller functions (service role only)

| Function | Purpose | Notable codes |
| --- | --- | --- |
| `dock_ctl_authorise_unlock` | issue a single-use command | `device_not_authorised`, `wrong_controller`, `telemetry_not_ready`, `reservation_ended`, `bad_request` |
| `dock_ctl_event` | report `unlocked` / `removed` / `relocked` | `wrong_controller`, `command_expired`, `out_of_order` |
| `dock_ctl_confirm_collection` | custody after verified removal | `wrong_controller`, `removal_not_verified` |
| `dock_ctl_report_state` | present, door, lock, online, battery, fault | `wrong_controller`, `bad_request` |
| `dock_ctl_confirm_return` | verified return | `wrong_controller`, `return_not_verified`, `presence_not_confirmed`, `wrong_item`, `needs_reconciliation` |

## I. Reservation safety and reconciliation

- A reservation whose **unlock was authorised** is never released by the clock, by a staff cancel or by a manager cancel. A database trigger turns any such release into `needs_reconciliation` (the "hardware-pending" state) and logs it. It ends only when the dock reports `relocked`, or a manager resolves it with `dock_reconcile_resolve` and a written reason.
- While a reservation needs reconciliation, the phone is not offered to anyone else and the person is told to see a manager.
- Delayed or duplicate events are recorded without creating custody twice; custody is only ever created by the confirmation functions after verified removal.
- Facility-level advisory locks serialise decisions; state and expiry are re-read after the lock is taken.

## J. Return verification, QR bypass and emergency custody

- **Return** through a dock needs: correct handset identity, presence, the correct compartment (own dock), door closed, lock confirmed, and a fresh report. Presence alone or identity alone is refused (`presence_not_confirmed`, `wrong_item`, `return_not_verified`). The person's return still works if their access has expired: the dock records it and asks a manager to complete it (`needs_reconciliation`) rather than leaving the phone out.
- **A QR return always works** for anyone holding the phone, but the phone is not offered again until the dock reports it is ready.
- **Manual QR collection is refused** for a secured phone (`dock_required`). Facilities without docks keep manual QR collection. Hand-overs between people are unaffected and still obey allocation rules (tested).
- **Emergency custody**: `dock_emergency_custody(phone, staff, reason, hardware_state)` and `dock_emergency_return(phone, reason, hardware_state)`. They need `manage_allocation`, record reason, authorising user, time, the dock state (`unknown`, `dock_offline`, `power_failure`, `door_stuck`, `manager_saw_removed` / `manager_saw_returned`) and a hardware snapshot in the append-only event log, and audit it. They cannot give a phone to someone who is not allowed it. They run in the database, so they need the manager's web session; **during a total power or internet failure a paper log and a mechanical key override are required**, which are hardware and procedure items outside this software.

## K. Reminders, Smart Exit and the future notification interface

- Today reminders are **on-screen** at sign-in and in the leaving check. They are computed from open custody, so they stop when custody closes (a verified return or an accepted hand-over). This follows from the design and was not given a new dedicated test in this milestone. They never block clocking out or leaving.
- **Planned (not built, no provider enabled, nothing paid):** proactive notifications by SMS, push or handset message. The interface to reserve is: `notification_outbox` rows with `kind` (`return_reminder`, `overdue`, `reservation_blocked`), the staff id (never a name or number in the log), a send-after time and a cancel-when-custody-closes rule; a provider adapter that is off by default. The existing outbox and sender interface for manager alerts is the pattern.

## L. Stations (migration `20261231000500`)

A kiosk can be tied to one dock by `dock_kiosk_station_set`. At that kiosk, automatic allocation (assigned and random) only offers phones in that dock's compartments, excluding faulty, missing, reserved, checked-out and incompatible phones. A person whose assigned phone is at another station is told so (`other_station`). A manager's temporary assignment is the one way to use another station's phone. Kiosks with no station allocate facility-wide as before. The station is read from the kiosk row on the server; nothing from the browser is trusted.

## M. Error codes (staff and device facing)

`not_configured`, `dedicated_unavailable`, `other_station`, `no_phone_available`, `needs_reconciliation`, `dock_required`, `controller_required`, `device_not_authorised`, `wrong_controller`, `telemetry_not_ready`, `command_expired`, `out_of_order`, `removal_not_verified`, `return_not_verified`, `presence_not_confirmed`, `wrong_item`, `reservation_ended`, `hardware_not_ready`, `access_ended`, `not_allocated`, `bad_request`. Messages are plain English and never expose database errors.

## N. Test evidence (simulated hardware, local)

`tests/db/dock.test.ts` (98 tests) covers: role rules and permissions, org admin and shift coordinator refused, random PCA pool never giving RN/TL phones, non-PCA never random, EN acting as TL and expiry, agency PCA/RN, concurrent PCAs, DECT versus Android compatibility, controller registration and revocation, wrong secret, replayed counter, wrong controller and compartment, expired and replayed commands, out-of-order events, stale/offline/fault telemetry, expired reservation after unlock authorisation, late removal, return with door open, without relock and with the wrong handset, QR bypass, emergency custody, stations and temporary assignment, role import preview and apply, staff trying to change their own role, cross-facility and cross-organisation refusals, and transfers respecting allocation. Existing QR, NFC, kiosk, guest and subscription suites are unchanged and pass. Real-Postgres concurrency suite passes. See `docs/PROGRESS.md` for the exact counts.

## O. Remaining dependencies (not software)

Dock hardware and controller selection; transport and gateway authentication; sensor set and reporting rate (sets sensible freshness windows); mechanical override and the power-failure procedure; the handset compatibility catalogue; notification provider choice; manager screens for models, controllers, stations, telemetry, emergency custody and role import (software, next).

## P. "Phones must be set up before use" and the manager screens (migration `20261231000700`, D-049)

- Facility switch `phones_require_setup`: when on, a phone with no allocation row is refused on collect (`phone_not_set_up`). Off by default for existing facilities, switched on when the first dock is created at a facility. `dock_setup_required_set(facility, on)` (manage_allocation, audited), `dock_unmanaged_phones(facility)` (view; feeds the Shift Readiness warning), `dock_hardware_overview(facility)` (feeds the hardware page).
- An acting responsibility always has an end within 90 days, through `dock_staff_acting_set` and `dock_staff_role_assign`.
- Screens: `/manage/equipment/hardware` (switch and warning list, docks with model and controller status and per-compartment telemetry, handset types, stations per tablet, report freshness, emergency handover and return, designation and acting roles) and `/manage/staff/import/roles` (preview, then apply; never overwrites an existing designation). Controller secrets are shown once when registered. All of them call the database functions above; the browser sends no facility, organisation or permission that is trusted.

