/**
 * Browser check of the billing page, the all-facilities overview and the operator page against STAGING (never production).
 * Needs the app running against the staging project (`npx next start -p 3100` with its NEXT_PUBLIC_SUPABASE_* values) and
 * STAGING_MANAGER_EMAIL / STAGING_MANAGER_PASSWORD / STAGING_MANAGER_TOTP_SECRET for a staging OWNER who has an authenticator.
 * Optional OPERATOR=1 expects that account to be listed in platform_admins (otherwise /platform must show "not found").
 * Also runs axe (WCAG 2 A/AA) on each page.
 */
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { totp } from "./totp.mjs";
const email = process.env.STAGING_MANAGER_EMAIL, pw = process.env.STAGING_MANAGER_PASSWORD;
if (!email || !pw) { console.error("Set STAGING_MANAGER_EMAIL and STAGING_MANAGER_PASSWORD"); process.exit(1); }
const B = process.env.APP_BASE ?? "http://localhost:3100";
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
let failed = 0;
const step = async (n, f) => { try { await f(); console.log("PASS", n); } catch (e) { failed++; console.log("FAIL", n, String(e).split("\n")[0]); await p.screenshot({ path: "./fail_" + n.replace(/\W/g, "_") + ".png" }); } };
const axe = async () => { const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa"]).analyze(); if (r.violations.length) throw new Error("axe: " + r.violations.map((v) => v.id).join(",")); };
const text = async () => (await p.locator("main").innerText());
await p.goto(B + "/login"); await p.getByLabel(/email/i).fill(email); await p.getByLabel(/password/i).fill(pw); await p.getByRole("button", { name: /sign in|log in/i }).click();
await p.locator("#code, h1").first().waitFor(); await p.waitForLoadState("networkidle");
if (/\/mfa$/.test(p.url())) { await p.locator("#code").fill(totp(process.env.STAGING_MANAGER_TOTP_SECRET)); await p.getByRole("button").first().click(); await p.waitForURL(/\/manage/); }
await step("plan and billing page shows plan, status and usage", async () => {
  await p.goto(B + "/manage/billing"); await p.locator("h1").first().waitFor(); const t = await text();
  if (!/Plan and billing/.test(t) || !/Pilot \(free\)/.test(t) || !/Free pilot/.test(t) || !/unlimited/.test(t)) throw new Error(t.slice(0, 300));
  await axe(); });
await step("the menu links to Plan for an owner", async () => { if (!(await p.getByRole("link", { name: "Plan", exact: true }).count())) throw new Error("no Plan link"); });
await step("all-facilities overview lists facilities with counts", async () => {
  await p.goto(B + "/manage/overview"); await p.locator("h1").first().waitFor(); const t = await text();
  if (!/All facilities/.test(t) || !/available/.test(t)) throw new Error(t.slice(0, 300));
  await axe(); });
await step("operator page", async () => {
  const r = await p.goto(B + "/platform"); await p.waitForLoadState("networkidle"); const t = await p.locator("body").innerText();
  if (process.env.OPERATOR === "1") { if (!/Organisations/.test(t) || /@/.test(await p.locator("main").innerText())) throw new Error("operator view wrong: " + t.slice(0, 200)); await axe(); }
  else if (r.status() !== 404 && !/could not be found|not found/i.test(t)) throw new Error("customer owner can see /platform: " + t.slice(0, 200)); });
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); await b.close(); process.exit(failed ? 1 : 0);
