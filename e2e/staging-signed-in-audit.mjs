/**
 * Signed-in pass over every reachable manager screen, against a STAGING Supabase project (never production).
 * Reads and reports only: it never clicks a button that changes data. Design is not judged here; it records facts a person can act on:
 * page errors, server errors, console errors, accessibility violations (axe WCAG 2 A/AA), sideways scrolling on a phone, and slow loads.
 *
 *   APP_BASE=http://localhost:3100 STAGING_MANAGER_EMAIL=... STAGING_MANAGER_PASSWORD=... node e2e/staging-signed-in-audit.mjs [out.json]
 * The app must be running against the staging project (`npx next start -p 3100` with the staging NEXT_PUBLIC_SUPABASE_* values).
 */
import { writeFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { totp } from "./totp.mjs";

const email = process.env.STAGING_MANAGER_EMAIL, pw = process.env.STAGING_MANAGER_PASSWORD;
if (!email || !pw) { console.error("Set STAGING_MANAGER_EMAIL and STAGING_MANAGER_PASSWORD"); process.exit(1); }
const B = process.env.APP_BASE ?? "http://localhost:3100";
const OUT = process.argv[2] ?? "signed-in-audit.json";

/** Pages without a dynamic segment, taken from the app folder, so a new page is audited automatically. */
function staticRoutes(dir = "app", base = "") {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name.startsWith("[") || name === "api") continue;
      const seg = /^\(.*\)$/.test(name) ? "" : "/" + name;
      out.push(...staticRoutes(p, base + seg));
    } else if (name === "page.tsx") out.push(base || "/");
  }
  return out;
}
const routes = [...new Set(staticRoutes().filter((r) => r.startsWith("/manage")))].sort();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const consoleErrors = []; const pageErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));

await page.goto(B + "/login");
await page.getByLabel(/email/i).fill(email);
await page.getByLabel(/password/i).fill(pw);
await page.getByRole("button", { name: /sign in|log in/i }).click();
await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 30000 }).catch(() => {});
// Owners and administrators must use two-step sign-in: enter the authenticator code whenever it is asked for.
async function stepUp() {
  if (!/\/mfa/.test(page.url())) return;
  if (!process.env.STAGING_MANAGER_TOTP_SECRET) throw new Error("Set STAGING_MANAGER_TOTP_SECRET (the authenticator key) for this account");
  await page.locator("#code").fill(totp(process.env.STAGING_MANAGER_TOTP_SECRET));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => !/\/mfa/.test(u.pathname), { timeout: 30000 });
}
await page.goto(B + "/manage", { waitUntil: "networkidle" });
await stepUp();
console.log("after sign-in:", new URL(page.url()).pathname);

const results = [];
const seen = new Set();
const queue = [...routes];
const dynamicSeen = new Set();
while (queue.length) {
  const route = queue.shift();
  if (seen.has(route)) continue; seen.add(route);
  consoleErrors.length = 0; pageErrors.length = 0;
  const t0 = Date.now();
  let status = 0, error = null;
  try { const r = await page.goto(B + route, { waitUntil: "networkidle", timeout: 45000 }); status = r?.status() ?? 0; } catch (e) { error = String(e).split("\n")[0]; }
  const ms = Date.now() - t0;
  const finalPath = new URL(page.url()).pathname;
  const h1 = (await page.locator("h1").first().innerText({ timeout: 2000 }).catch(() => "")).slice(0, 80);
  const body = (await page.locator("body").innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
  const visibleError = /something went wrong|application error|internal server error|could not load|unexpected error|not found/i.test(body.slice(0, 600)) ? body.slice(0, 160) : null;
  let axeIds = [];
  try { axeIds = (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}(${v.nodes.length})`); } catch { axeIds = ["axe-failed"]; }
  // Phone width: no sideways scrolling.
  await page.setViewportSize({ width: 390, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0);
  await page.setViewportSize({ width: 1280, height: 900 });
  // Discover dynamic child pages (first of each kind) through links.
  const links = await page.$$eval("a[href^='/manage']", (as) => as.map((a) => a.getAttribute("href").split("#")[0].split("?")[0]));
  for (const l of links) {
    const shape = l.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id");
    if (!seen.has(l) && !routes.includes(l) && !dynamicSeen.has(shape) && /[0-9a-f]{8}-[0-9a-f-]{27}/i.test(l)) { dynamicSeen.add(shape); queue.push(l); }
  }
  results.push({ route, finalPath, status, ms, h1, redirected: finalPath !== route, error, visibleError, consoleErrors: [...consoleErrors], pageErrors: [...pageErrors], axe: axeIds, overflowPx: overflow });
  console.log(`${status || "ERR"} ${ms}ms ${route}${finalPath !== route ? " -> " + finalPath : ""} | ${h1} | axe:${axeIds.length} overflow:${overflow}${visibleError ? " | TEXT: " + visibleError.slice(0, 60) : ""}`);
}
writeFileSync(OUT, JSON.stringify(results, null, 2));
await browser.close();
