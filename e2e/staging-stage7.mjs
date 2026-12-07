/**
 * Browser check of the Stage 5-7 manager pages against STAGING (never production): recurring tasks, quarantine, maintenance,
 * the operations report and the all-facilities report, with axe (WCAG 2 A/AA) on each page.
 * Needs STAGING_MANAGER_EMAIL / STAGING_MANAGER_PASSWORD for a staging OWNER with two facilities and at least one item, and APP_BASE
 * (default the staging site). Creates one task schedule and one quarantine record in that fictional organisation.
 */
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
const email = process.env.STAGING_MANAGER_EMAIL, pw = process.env.STAGING_MANAGER_PASSWORD;
if (!email || !pw) { console.error("Set STAGING_MANAGER_EMAIL and STAGING_MANAGER_PASSWORD"); process.exit(1); }
const B = process.env.APP_BASE ?? "https://assettap-staging.vercel.app";
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
let failed = 0;
const step = async (n, f) => { try { await f(); console.log("PASS", n); } catch (e) { failed++; console.log("FAIL", n, String(e).split("\n")[0]); await p.screenshot({ path: "./fail_" + n.replace(/\W/g, "_") + ".png" }).catch(() => {}); } };
const axe = async () => { const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa"]).analyze(); if (r.violations.length) throw new Error("axe: " + r.violations.map((v) => `${v.id}:${v.nodes[0]?.target?.join(" ")}`).join(" | ")); };
const text = async () => (await p.locator("main").innerText());
const open = async (path) => { const r = await p.goto(B + path); await p.locator("h1").first().waitFor(); if (r && r.status() >= 400) throw new Error("HTTP " + r.status()); };

await p.goto(B + "/login"); await p.getByLabel(/email/i).fill(email); await p.getByLabel(/password/i).fill(pw); await p.getByRole("button", { name: /sign in|log in/i }).click();
await p.waitForLoadState("networkidle"); await p.goto(B + "/manage"); await p.waitForLoadState("networkidle");
if (/\/mfa/.test(p.url())) { await p.getByRole("button", { name: "Set up later" }).click(); await p.waitForURL(/\/manage/, { timeout: 30000 }); }

await step("tasks: a facility with no shifts can add a task, and it is listed", async () => {
  await open("/manage/tasks"); await p.getByLabel(/Task name/).fill("Wipe handsets"); await p.getByRole("button", { name: /add|save|create/i }).first().click();
  await p.waitForLoadState("networkidle"); const t = await text();
  if (!/Wipe handsets/.test(t) || /Give the task a name/.test(t)) throw new Error(t.slice(0, 300));
  await axe(); });
await step("tasks: an empty name is refused with a clear reason", async () => {
  await open("/manage/tasks"); await p.getByLabel(/Task name/).fill("  ");
  await p.evaluate(() => { const i = document.getElementById("task-title"); i.removeAttribute("required"); i.removeAttribute("minlength"); i.closest("form").noValidate = true; }); await p.getByRole("button", { name: /add|save|create/i }).first().click(); await p.waitForLoadState("networkidle");
  if (!/name of 3 to 80/.test(await text())) throw new Error("no clear reason"); });
await step("quarantine: place an item, it shows as in quarantine", async () => {
  await open("/manage/quarantine"); await p.locator("#q-asset").selectOption({ index: 1 }); await p.locator("#q-reason").fill("Battery swelling");
  await p.getByRole("button", { name: "Quarantine", exact: true }).click(); await p.waitForLoadState("networkidle");
  if (!/Battery swelling/.test(await text())) throw new Error((await text()).slice(0, 300));
  await axe(); });
await step("maintenance page loads", async () => { await open("/manage/maintenance"); await axe(); });
await step("operations report shows all four sections and a CSV link", async () => {
  await open("/manage/reports/operations"); const t = await text();
  for (const s of ["Inspections", "Recurring tasks", "Quarantine", "Repair jobs"]) if (!t.includes(s)) throw new Error("missing " + s);
  if (!(await p.getByRole("link", { name: "Download CSV" }).count())) throw new Error("no CSV link");
  await axe(); });
await step("operations CSV downloads", async () => {
  const href = await p.getByRole("link", { name: "Download CSV" }).getAttribute("href"); const r = await p.request.get(B + href);
  if (r.status() !== 200 || !/csv/.test(r.headers()["content-type"] ?? "") || !(await r.text()).includes("Quarantine")) throw new Error("bad csv " + r.status()); });
await step("all-facilities report lists both facilities", async () => {
  await open("/manage/reports/all-facilities"); const t = await text();
  if (!/Check North/.test(t) || !/Check South/.test(t)) throw new Error(t.slice(0, 300));
  await axe(); });
await b.close(); console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
