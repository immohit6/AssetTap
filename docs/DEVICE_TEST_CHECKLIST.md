# AssetTap staging device checklist

Use a fictional facility with a clearly labelled test item and test staff. Use the staging address for every scan. Record the date, staging commit, device, operating system, browser and outcome beside each check. The person running the test can mark **Pass**, **Fail** or **Blocked** and record what they saw and what they did beforehand.

| Device | Check | Expected result | Result |
| --- | --- | --- | --- |
| iPhone with Safari | Scan the printed label using the camera at normal working distance. | The correct equipment name and facility appear. | |
| Android phone with Chrome | Scan the same label and sign in with Employee ID and PIN. | The existing collection or return action opens and fits on screen. | |
| Phone with a screen lock | Sign in with a PIN and add a passkey. Use an optional phone name. | The phone asks for its usual unlock method. My passkeys shows the name and added date. | |
| Same phone | Close the page, scan the label again and use the phone’s passkey. Collect the test item, then rescan and return it. | Each action has a confirmation. A collection shows the server-confirmed return deadline. | |
| Same phone | Dismiss the phone’s passkey prompt and use the Employee ID and PIN. | PIN sign-in works without reloading the page. | |
| Same phone | While entering a fictional fault note, leave the passkey session open for ten minutes. Sign in with the same passkey. | The ended-session message appears. The same passkey restores the note while the item is still eligible. | |
| Same phone | Start a fresh session and check My passkeys. Remove the phone’s passkey. | The list reflects the removal and PIN sign-in still works. | |
| Manager phone or laptop | Switch off the test person’s passkeys from Staff and check the Admin log. | The confirmation names the person. The count updates, the log records the change and their PIN still works. | |
| Shared tablet | Sign in with the existing badge or Employee ID and PIN. Collect and return a test item. | The tablet clears the session between users and shows the existing sign-in choices. | |
| Phone on weak Wi-Fi | Start a collection, briefly lose signal and retry if prompted. | The screen explains how to retry and the action is recorded once. | |
| Phone and tablet | Rotate the screen and use text magnification. | Main actions remain readable and reachable. | |

Before the passkey checks, confirm staging uses its intended hostname and passkeys are enabled there. Record any phones that can add a passkey but cannot use it. Leave production settings as they are. Remove the test passkeys and return the test items when finished. Use a Stripe test card for any separate checkout check.
