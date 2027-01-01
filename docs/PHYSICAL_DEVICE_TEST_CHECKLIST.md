# Physical device test checklist (owner to run)

**Status of every line below: AWAITING OWNER EXECUTION.** Nothing on this page has been tested on a physical device. Automated Chromium tests and emulated phone/tablet sizes exist (see `docs/FINAL_TEST_RESULTS.md`), and they are **not** a substitute.

How to record: for each row write Pass, Fail or Not applicable, the date, your initials and a short note. A Fail on a safety row (marked ★) blocks the controlled pilot.

Use the staging site, a fictional facility and a test manager login. Never use real staff details.

## Devices

| Tag | Device | Browser |
| --- | --- | --- |
| D1 | iPhone | Safari |
| D2 | Android phone | Chrome |
| D3 | iPad | Safari |
| D4 | Samsung Android tablet | Chrome |
| D5 | MacBook | Safari and Chrome |
| D6 | Windows computer | Edge and Chrome |
| D7 | The actual shared kiosk tablet, in its real location | Its real browser |

## Checks (run each on every device it applies to)

| # | Check | Devices | Pass condition |
| --- | --- | --- | --- |
| 1 | ★ Scan a printed QR label with the camera app; the AssetTap page opens | D1 D2 D3 D4 | Opens in under 3 seconds, shows the right item |
| 2 | ★ Camera permission prompt (if the page asks) is understandable and refusing it leaves a working fallback | D1 D2 D3 D4 D7 | Staff can still type the item code |
| 3 | ★ Collect an item: Employee ID, PIN, confirm | all | Under 15 seconds; clear success message |
| 4 | ★ Return an item | all | Under 10 seconds; clear success message |
| 5 | Keyboard appearance: the number pad appears for the PIN, the field is not hidden behind the keyboard | D1 D2 D3 D4 D7 | PIN box and button both visible while typing |
| 6 | Touch targets: every button can be tapped first time with a thumb, wearing gloves if staff do | D1 D2 D3 D4 D7 | No mis-taps |
| 7 | Rotate portrait and landscape mid-task | D1 D2 D3 D4 D7 | Nothing lost, no sideways scrolling |
| 8 | ★ Session clearing on the shared kiosk: after a collect, the next person sees the sign-in screen and none of the previous person's details | D7 | Cleared within the idle time; browser Back does not reveal it |
| 9 | ★ Walk away mid-sign-in: the screen resets by itself | D7 | Resets |
| 10 | Report a fault from a phone | D1 D2 | Under 30 seconds |
| 11 | Complete a recurring task and an inspection on the kiosk | D7 D3 D4 | Works, photo upload works if enabled |
| 12 | Manager: log in, open the live board, find overdue equipment | D5 D6 D3 | Under 10 seconds |
| 13 | Manager: print QR labels on A4 label paper; check size, scan the printed label | D5 D6 | Labels are 70 x 42 mm cells, scan first time from 20 cm |
| 14 | Manager: print-to-PDF a report; check it is readable | D5 D6 | No cut-off columns |
| 15 | Add to home screen / bookmark; sign in again | D1 D2 D3 D4 | Works |
| 16 | Real-network performance: on Wi-Fi in the facility, and on mobile data | D1 D2 D7 | Collect completes; note the time. Poor Wi-Fi: no false success, a clear retry message |
| 17 | Screen reader (VoiceOver / TalkBack) on sign-in and collect | D1 D2 | Every control is announced with a sensible name |
| 18 | Text size increased to the largest setting | D1 D2 | Still usable |
| 19 | Sunlight and a dim night shift: can labels and screens be read? | D1 D2 D7 | Readable |

## Sign-off
Tester name, date, devices and operating system versions, and the list of Fails with photos. Send to the project owner; each Fail becomes an issue with a severity.
