# Guest staff: time-limited access (migration `20261229000100`)

Plain-English summary for the owner, then the technical contract.

## What it does

Agency staff, temporary staff and new starters can use equipment for a period a manager chooses (8 hours, 12 hours, 24 hours, 7 days, or a custom start and end; at most 90 days) and only the equipment the manager ticks. They sign in like everyone else: Employee ID and their own 6-digit PIN (or a registered badge and PIN). There are no shared logins and no self-registration. A manager adds the guest, AssetTap creates a unique ID (`G-` plus six characters), and gives a one-time setup code so the guest chooses their own PIN.

When access ends, by time or by a manager revoking it, the guest can still **return** what they hold but cannot collect or hand over anything. Nothing is ever returned automatically. If they still hold equipment when access ends, the managers responsible get one e-mail (once per period).

## Who can do what

| Action | Needed |
| --- | --- |
| Add, extend, revoke, change equipment, new setup code, authorise another shift, see history | `manage_guests`: owner, administrator, manager with a grant for that facility, or a **shift coordinator** with a grant |
| Add a *permanent* person, or convert a guest to permanent | `manage_staff` (coordinators cannot) |
| Make someone a shift coordinator | owner or administrator (`manage_members`) |

A shift coordinator is the explicit delegation: it carries `view` and `manage_guests` only, so it cannot create assets, change roles, add permanent staff or reach billing.

## How it is enforced

1. `perform_asset_action` (the one door staff use; `service_role` only) checks the person's access state on every request: `permanent`, `active`, `scheduled`, `expired` or `revoked`, computed from the clock at that moment. No scheduled job is involved, so expiry cannot be late.
2. Equipment is an allow-list: categories and/or individual items. Nothing is allowed by default. Restricted items (keys, radios) need to be ticked explicitly.
3. A trigger on `custody` is a second line of defence: even a direct database insert cannot give equipment to a guest without current, permitted access.
4. Revocation and extension take the same per-person lock as collection, so a revoke and a simultaneous collect resolve cleanly (proved on real Postgres).
5. Hand-overs: offers to a guest who may not hold the item look like "colleague not found"; an offer already pending when access ends can no longer be accepted; revoking cancels incoming offers.
6. Access periods are append-only (no delete, truncate, or edit of who/when, only end time, equipment and revocation), and every manager action is audited.

Response codes staff may see: `access_not_started`, `access_ended`, `not_permitted` (plus the existing ones). Lookups also return `return_only` and `access_expires_at` for guests.

## Returning agency staff and converting

* Search finds an existing person (facility managers within their facility; owners and administrators across the organisation). **Authorise another shift** adds a new access period to the same person: same Employee ID, same PIN, same history, no duplicate identity. Every period must be authorised explicitly, with its own equipment list; a new period never inherits the last one's equipment.
* A guest can be authorised at another facility of the same organisation (a second `staff` row on the same person).
* **Make permanent** keeps the same person, ID, PIN and every past record; it only removes the access limits.

## What a guest cannot do

Hold a manager account, change their own access, reach another facility, or self-register. A deactivated guest cannot sign in at all (a manager returns their items).

## Tests

* `tests/db/guests.test.ts`: 48 tests on the real migrations (PGlite).
* `tests/db/concurrency.pg.test.ts`: 5 guest race tests on real Postgres (revoke versus concurrent collects, expiry mid-stream, revoked versus active racing for one item, extend versus revoke, direct insert refused).
* `tests/unit/guests.test.ts`: ID format, presets, form validation, e-mail template.

## Not done / decisions for later

* Guests are registered for one facility at a time (re-authorise to add another).
* The guest alert e-mail names the guest (the only alert that names a person) so the manager can act; it goes only to managers who can manage that guest.
* No browser (Playwright) test of the Guests page yet.
* Not applied to staging or production.
