# Setting up the Vercel staging site (owner steps)

Why: Stages 2 to 7 are built and tested, but nobody has seen the signed-in pages in a real browser. A staging site lets you (and me) click through them against the **staging** database, with no risk to production.

The session that built this cannot reach Vercel (the network blocks it) and has no Vercel login, so these steps need you. About 15 minutes. Nothing here touches production.

## 1. Create a second Vercel project
1. In Vercel, **Add New > Project**, import the same GitHub repository (`immohit6/AssetTap`).
2. Name it `assettap-staging`.
3. **Production Branch:** set it to `dev/stage7-owner-totals` (the newest branch in the stack; it contains Stages 2 to 7). Do not use `main`.
4. Region is already `syd1` through `vercel.json`. Leave the framework as Next.js.

## 2. Environment variables (Project > Settings > Environment Variables)
Use **staging** values only. Never copy anything from the production project.

| Name | Value | Sensitive? |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL of `assettap-staging` (`nzpdleornpwpovtthebb`) | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable key of `assettap-staging` | no |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key of `assettap-staging` | **yes** |
| `PIN_PEPPER` | A new random 64-character value (not the production one) | **yes** |
| `APP_URL` | The staging address Vercel gives you, e.g. `https://assettap-staging.vercel.app`, no trailing slash | no |
| `CRON_SECRET` | A new random 32+ character value | **yes** |

Stripe: leave all `STRIPE_*` variables **empty** for now. The app then shows billing as unavailable rather than charging anyone. Add Stripe **test** keys later if you want to test payments (never live keys; `STRIPE_ALLOW_LIVE` must stay unset).

Do not paste any of these keys into chat. Put them straight into Vercel.

## 3. Deploy and check
1. Deploy. Confirm the build is green.
2. Open the site and sign in with a staging test account (the fictional ones from `docs/DEPLOYMENT.md`, "Update 5 Dec 2026"), or create a new fictional organisation.
3. Click through, in this order: Manage > Tasks, Quarantine, Maintenance (service type and warranty), Reports > Operations report, Reports > All facilities (owner account only).
4. Tell me what looks wrong, in plain words or with screenshots.

## 4. After it works
- Tell me the staging address. I can then run the browser and accessibility suites against it and update `docs/DEPLOYMENT.md`.
- Printed QR labels and kiosk links embed `APP_URL`; staging labels are for testing only, never for real use.
- The scheduled e-mail job exists on staging too, but no e-mail provider is connected, so nothing is sent.
