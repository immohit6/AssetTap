/** Browser check of plan gating on STAGING data (never production): a facility on the Essential (starter) plan sees the upgrade notice on locked pages and works on unlocked ones. */
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
const email = process.env.STAGING_MANAGER_EMAIL, pw = process.env.STAGING_MANAGER_PASSWORD;
if (!email || !pw) { console.error("Set STAGING_MANAGER_EMAIL and STAGING_MANAGER_PASSWORD"); process.exit(1); }
const B = process.env.APP_BASE ?? "http://localhost:3100";
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
let failed = 0;
const step = async (n, f) => { try { await f(); console.log("PASS", n); } catch (e) { failed++; console.log("FAIL", n, String(e).split("\n")[0]); await p.screenshot({ path: "./fail_" + n.replace(/\W/g, "_") + ".png" }).catch(() => {}); } };
const axe = async () => { const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa"]).analyze(); if (r.violations.length) throw new Error("axe: " + r.violations.map((v) => `${v.id}:${v.nodes[0]?.target?.join(" ")}`).join(" | ")); };
const text = async () => (await p.locator("main").innerText());
const open = async (path) => { await p.goto(B + path); await p.locator("h1").first().waitFor(); };
await p.goto(B + "/login"); await p.getByLabel(/email/i).fill(email); await p.getByLabel(/password/i).fill(pw); await p.getByRole("button", { name: /sign in|log in/i }).click();
await p.waitForLoadState("networkidle"); await p.goto(B + "/manage"); await p.waitForLoadState("networkidle");
if (/\/mfa/.test(p.url())) { await p.getByRole("button", { name: "Set up later" }).click(); await p.waitForURL(/\/manage/, { timeout: 30000 }); }
const locked = process.env.LOCKED ?? "quarantine,operations";
const textHas = process.env.TEXT_HAS ? new RegExp(process.env.TEXT_HAS) : null;
const expect = { quarantine: ["/manage/quarantine", /not part of your plan/i], operations: ["/manage/reports/operations", /not part of your plan/i], all: ["/manage/reports/all-facilities", /not part of your plan/i] };
for (const k of locked.split(",").filter(Boolean)) await step(`locked: ${k} shows the upgrade notice`, async () => { await open(expect[k][0]); const t = await text(); if (!expect[k][1].test(t)) throw new Error(t.slice(0, 200)); await axe(); });
for (const k of (process.env.OPEN ?? "tasks").split(",")) await step(`open: ${k} still works`, async () => { await open("/manage/" + k); const t = await text(); if (/not part of your plan/i.test(t)) throw new Error("wrongly locked"); if (textHas && !textHas.test(t)) throw new Error("missing text: " + t.slice(0, 200)); await axe(); });
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); await b.close(); process.exit(failed ? 1 : 0);
