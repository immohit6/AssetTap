# Review of the marketing website branch (`feat/marketing-website`, draft PR #9)

Reviewed 2 Dec 2026 at commit `65275ba` (parent: `main` at `1b1cac1`). Method: read all 8 changed files, dry-run merges, then ran the real checks in an **isolated git worktree** outside the repository, so neither the marketing branch nor the programme branch was modified. Nothing was committed to, pushed to, or merged into the marketing branch. No deployment, no payments.

## Verdict

**Do not merge yet: one blocking defect (the production build fails).** Everything else is small. The branch is otherwise high quality: honest copy, no new dependencies, no external requests, CSP-clean, and a billing contract that matches the programme plan. With the three mechanical fixes below it builds, passes lint and strict typecheck, passes the 167 existing tests and passes an automated accessibility scan on desktop and phone.

## What was run (real results)

| Check | On the branch as committed | With the proposed fixes (worktree only) |
| --- | --- | --- |
| `npm ci` | pass; `package.json` and lockfile identical to `main`, 0 vulnerabilities | same |
| `npm run lint` | pass | pass |
| `npm run typecheck` | **FAIL** (4 errors) | pass |
| `npm test` | 167 passed, 6 skipped (the existing suite; the branch adds no tests) | same |
| `npm run build` | **FAIL** (type check stage, 9 errors) | pass; `/` and `/pricing` generated as static pages |
| Browser (Chromium, production build): 57 checks incl. demo, pricing toggle, links, focus, 4 viewports, axe | 12 failed (see findings) | 4 axe scans pass; 8 remaining are MK-4 (real) and the tap-size heuristic (not a failure, see MK-12) |

Merge dry runs: into `main` **clean**. Into `dev/commercial-programme` **one conflict**, `app/page.tsx` (my one-line wording fix inside the page the marketing branch replaces entirely); `docs/BUILD_LOG.md` auto-merges.

## Findings

Verification: **V** = reproduced in this review by command output or browser.

| ID | Severity | Finding | Ver |
| --- | --- | --- | --- |
| MK-1 | **Blocker** | `components/marketing/ProductDemo.tsx:19`: `rows.find(...) ?? rows[0]` is typed `Row \| undefined` under the project's strict `noUncheckedIndexedAccess`, so `npm run typecheck` and `npm run build` fail. CI and a Vercel deploy would both fail. | V |
| MK-2 | Serious (accessibility, WCAG 1.4.3) | One colour, `#56816a`, is used for small labels, step numbers and checkmarks at 3.7 to 4.4:1 contrast (needs 4.5:1). 15 elements on `/` and `/pricing` (axe, exact). | V |
| MK-3 | Minor (accessibility) | Heading order: the demo's "Equipment overview" is an `h3` directly after the page `h1`. | V |
| MK-4 | Medium (accuracy) | The demo's "Staff scan" tab shows an item's status immediately, with a simulated identity and **no Employee ID/PIN step**. The real product shows only the item name and facility until a person signs in, and never reveals other people's holds. The simulation should include a sign-in step, and the unavailable wording should match ("Someone else has this item right now"). Also the demo says "In use"; the product says "Checked out". | V |
| MK-5 | Medium (commercial) | Plan limits vs reality: Starter allows **15 assets**, but the programme's own pilot dataset (10 phones, 5 radios, 5 key sets) is 20 items and a typical care home will exceed 15. Professional (75) fits. GST treatment is stated only as "not final". Features marked "(planned)" must be tied to a shipped/planned flag so the label disappears when the feature ships and not before. Owner decisions. | V (content) |
| MK-6 | Low | Design divergence: marketing pages use ad-hoc hex colours; the app (`/login`, `/signup`, `/manage`) uses the tokens in `app/globals.css`. Visitors move from one look to another at sign-up. | V (screenshots) |
| MK-7 | Low | No contact or support route on the marketing pages (the placeholder email was removed, correctly, but nothing replaces it). Needed before launch (see roadmap M6.5, O-13). | V |
| MK-8 | Low | No tests for the demo or pricing toggle in the repository. The validation script used here can be adapted into the Playwright suite (M1.4). | V |
| MK-9 | Low | No Open Graph/canonical metadata or sitemap for the marketing pages. | V |
| MK-10 | Low (integration) | `components/marketing/plans.ts` is a UI-only copy of plan data, with annual amounts as floating-point numbers (`278.40`). A single shared plan registry is needed before billing (see `docs/BILLING_ARCHITECTURE.md`). | V |
| MK-11 | Info | Header nav links are 20 px tall. WCAG 2.2 target-size (2.5.8) is probably satisfied by the spacing exception, so this is **not** a compliance failure, but 44 px is better for touch on the wrapped phone menu. (My automated "under 24 px" check was stricter than the standard and flagged these; I am not counting them as defects.) | V |

Confirmed good: no new dependencies or scripts; no network requests beyond the site itself; no console errors or CSP violations; every internal link and anchor resolves; `/signup` and `/login` links work; prices $29/$59/$149 and annual $23.20/$47.20/$119.20 per month ($278.40/$566.40/$1,430.40 per year) compute correctly; annual toggle exposes its pressed state; FAQ works by keyboard; skip link is the first keyboard stop and every focus stop has a visible outline; no horizontal scrolling at 320, 390 and 810 px; demo logic is correct (counts update, faulty and overdue items cannot be collected, Reset works); plan buttons carry no price or plan in the URL, exactly as the contract requires.

## Proposed fixes (validated in the worktree; for the marketing branch's author to apply)

Run from the repository root of `feat/marketing-website`:

```bash
# MK-1 (blocker): non-null assertion, rows is a non-empty constant list
sed -i 's/const asset = rows.find(r => r.id === selected) ?? rows\[0\];/const asset = rows.find(r => r.id === selected) ?? rows[0]!;/' components/marketing/ProductDemo.tsx

# MK-3: heading level (h3 -> h2)
sed -i 's#<h3 className="mt-1 text-2xl font-bold tracking-tight text-\[\#123f37\]">Equipment overview</h3>#<h2 className="mt-1 text-2xl font-bold tracking-tight text-[\#123f37]">Equipment overview</h2>#' components/marketing/ProductDemo.tsx

# MK-2: one colour token, #56816a (3.7 to 4.4:1) -> #437059 (at least 4.78:1 on every background used)
grep -rl '#56816a' app components | xargs sed -i 's/#56816a/#437059/g'
```

After these, `npm run typecheck`, `npm run lint`, `npm run build` pass and the axe scans of `/` and `/pricing` on desktop and phone report no serious or critical violations. MK-4 (demo sign-in step and wording) needs a content decision by the author and is not part of the patch.

## Merge guidance

1. Fix MK-1, MK-2, MK-3 on the marketing branch; confirm CI is green.
2. Merge marketing first (clean into `main`). Then rebase the programme branch and resolve `app/page.tsx` by taking the marketing version (my wording fix becomes unnecessary).
3. Owner decisions (MK-5): asset caps, GST wording, trial terms. Until then keep the pricing page labelled as indicative, as it is now.
4. Before launch: real contact path (MK-7), shared design tokens (MK-6, roadmap M5.1/M5.8), tests (MK-8).
