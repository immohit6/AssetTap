# System health guide (for the owner)

Two screens in the operator portal (`/platform`, owner role only):

- **System health** (`/platform/health`): one page answering "is AssetTap healthy?". Read-only.
- **Emergency** (`/platform/emergency`): the break-glass switches. Each needs your authenticator code, a written reason, and is recorded in Audit history.

## What System health shows

| Check | What it means | Warn / act |
| --- | --- | --- |
| Database | The app can ask the database a question | Act now if it fails |
| Daily job | When the nightly job last ran and whether every step worked | Warn after 36 hours without a run, or a failed step |
| Failed job runs (7 days) | How many nightly runs had a failing step | Warn at 1, act at 3 |
| Oldest waiting alert | Age of the oldest alert not yet delivered | Warn at 60 minutes, act at 24 hours |
| Alerts that gave up | Alerts that failed all their retries | Warn at 1, act at 10 |
| Emergency controls | Whether any switch is left on | Warn while any is on, so it is not forgotten |

The numbers live in `lib/health.ts` (`THRESHOLDS`) and are tested in `tests/unit/health.test.ts`.

### "Not configured" means not watched

The app cannot see these from inside, so they are shown as **Not configured** and are never reported as healthy:

| Not monitored | What would monitor it | Owner decision |
| --- | --- | --- |
| Website uptime | An external uptime service (for example Vercel monitoring or a paid checker) pinging the site | Choose and pay for one |
| Error rate | An error-tracking service | Choose one (new external service) |
| E-mail delivery | An e-mail provider (none is connected; alerts appear in the app only) | Choose one |
| Database backups | Supabase dashboard, Database, Backups | Check it yourself weekly until automated |
| Stripe notifications | Live Stripe (not switched on) | Later |

Until these exist, **nobody is paged**. Alerts are only what you see when you open the page. Recommendation: open System health every working day during a pilot, and connect an uptime service before the first paying customer.

## Emergency controls

| Control | Effect | Does not affect |
| --- | --- | --- |
| Maintenance mode | Manager pages and sign-up show a short notice (HTTP 503). Visible within about 10 seconds | Staff scanning, collect, return, kiosks, the operator portal |
| Pause new sign-ups | New organisations cannot be created | Existing customers |
| Switch optional features off | Only core features (returns, history) stay on | Core features, staff returns |
| Sign all managers out | Ends every manager login; platform staff stay signed in | Staff (they have no logins) |
| Suspend one customer | Existing control on the customer's page | Returns still work for suspended customers |

If the database cannot be reached, the web server treats every switch as off (it does not block everyone because it cannot read a switch).
