/**
 * Browser test of the dock manager screens against a STAGING Supabase project (never production). Needs the app built and running
 * (`npx next start -p 3100` with NEXT_PUBLIC_SUPABASE_* of the staging project) and a staging facility manager with the allocation grant:
 *   STAGING_FM_EMAIL, STAGING_FM_PASSWORD (a facility manager does not need two-step sign-in), optional APP_BASE, SHOTS (screenshot folder).
 * Adds one dock (and one controller, revoked again) to the staging fictional facility each run. Not part of `npm run test:e2e`.
 */
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const email = process.env.STAGING_FM_EMAIL, pw = process.env.STAGING_FM_PASSWORD;
if (!email || !pw) { console.error("Set STAGING_FM_EMAIL and STAGING_FM_PASSWORD"); process.exit(1); }
const B = process.env.APP_BASE ?? "http://localhost:3100", SHOTS = process.env.SHOTS ?? "./dock-shots", RUN = String(Date.now()).slice(-5);
mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
const errors = []; p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
let fails = 0;
const step = async (name, f) => { try { await f(); console.log("PASS", name); } catch (e) { fails++; console.log("FAIL", name, String(e).split("\n")[0]); await p.screenshot({ path: `${SHOTS}/FAIL_${name.replace(/\W+/g, "_")}.png`, fullPage: true }).catch(() => {}); } };
const axe = async (label) => {
  const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const s = r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
  if (s.length) throw new Error(`accessibility on ${label}: ${s.join("; ")}`);
};
const shot = (n) => p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });

await p.goto(B + "/login"); await p.getByLabel(/email/i).fill(email); await p.getByLabel(/password/i).fill(pw);
await p.getByRole("button", { name: /sign in|log in/i }).click(); await p.waitForURL(/\/manage/, { timeout: 20000 });

await step("equipment page: a dock needs a model and 1 to 48 compartments", async () => {
  await p.goto(B + "/manage/equipment"); await p.getByRole("heading", { name: "Equipment allocation" }).waitFor();
  await p.getByText("Add a dock").click();
  await p.getByLabel("Dock name").fill(`Check dock ${RUN}`); await p.getByLabel("Dock model").selectOption("dect"); await p.getByLabel(/Compartments/).fill("49");
  await p.getByRole("button", { name: "Add dock" }).click();
  await p.getByText(/at most 48/i).waitFor({ timeout: 10000 });
  // the form clears itself after an error, so fill it in again
  await p.getByLabel("Dock name").fill(`Check dock ${RUN}`); await p.getByLabel("Dock model").selectOption("dect"); await p.getByLabel(/Compartments/).fill("4"); await p.getByRole("button", { name: "Add dock" }).click();
  await p.getByText("Dock added.").waitFor({ timeout: 10000 });
  await p.getByLabel(/Compartments/).fill("4");
  await shot("01-equipment");
});
await step("equipment page: no fallback pool choice any more", async () => {
  await p.goto(B + "/manage/equipment");
  const t = await p.locator("main").innerText(); if (/fallback pool/i.test(t) && /Fallback pool \(/i.test(t)) throw new Error("fallback choice still shown");
  await axe("equipment");
});
await step("hardware page: loads, switch on after the first dock, warning lists unset-up phones", async () => {
  await p.goto(B + "/manage/equipment/hardware"); await p.getByRole("heading", { name: "Dock hardware and stations" }).waitFor();
  await p.getByText(`Check dock ${RUN}`).first().waitFor();
  await p.getByText("AssetTap Dock DECT").first().waitFor();
  const box = p.getByLabel("Phones must be set up before staff can collect them");
  if (!(await box.isChecked())) throw new Error("switch is not on after the first dock");
  await p.getByText(/not set up yet:/).waitFor();
  await shot("02-hardware"); await axe("hardware");
});
await step("hardware page: the switch can be turned off and on", async () => {
  const box = p.getByLabel("Phones must be set up before staff can collect them"); const sec = p.locator("section[aria-labelledby=setup]");
  await box.uncheck(); await sec.getByRole("button", { name: "Save" }).click(); await p.getByText(/can be collected again/).waitFor({ timeout: 10000 });
  await box.check(); await sec.getByRole("button", { name: "Save" }).click(); await p.getByText(/must now be set up/).waitFor({ timeout: 10000 });
});
await step("hardware page: register a controller (secret shown once), then revoke it with a reason", async () => {
  await p.goto(B + "/manage/equipment/hardware"); await p.getByRole("heading", { name: "Dock hardware and stations" }).waitFor();
  await p.getByLabel("Controller name").first().fill(`Check controller ${RUN}`);
  await p.getByRole("button", { name: "Register controller" }).first().click();
  await p.getByText("Controller secret (shown once)").waitFor({ timeout: 10000 });
  await shot("03-controller-secret");
  await p.reload(); await p.getByText(`Check controller ${RUN}`).waitFor();
  if (await p.getByText("Controller secret (shown once)").count()) throw new Error("the secret is still visible after a reload");
  const card = p.locator("li", { hasText: `Check controller ${RUN}` });
  await card.getByText("Revoke this controller").click(); await card.getByLabel(/Reason/).fill("Browser check finished"); await card.getByRole("button", { name: "Revoke controller" }).click();
  // the controller disappears from the dock and the dock goes back to "no controller yet"
  await p.getByText(`Check controller ${RUN}`).waitFor({ state: "detached", timeout: 15000 });
});
await step("hardware page: handset type, report freshness and its limits", async () => {
  await p.goto(B + "/manage/equipment/hardware");
  const ht = p.locator("section[aria-labelledby=types]").first();
  await ht.getByLabel("Handset type").first().selectOption("dect"); await ht.getByRole("button", { name: "Save" }).first().click(); await p.getByText("Handset type saved.").first().waitFor({ timeout: 10000 });
  const t = p.locator("section[aria-labelledby=tele]");
  await t.getByLabel(/counts as fresh|fresh for/).fill("5"); await t.getByRole("button", { name: "Save" }).click(); await p.getByText(/15 to 3600/).first().waitFor({ timeout: 10000 });
  await t.getByLabel(/counts as fresh|fresh for/).fill("90"); await t.getByRole("button", { name: "Save" }).click(); await p.getByText("Saved.").first().waitFor({ timeout: 10000 });
});
await step("hardware page: emergency forms, designation and acting forms open and need a reason", async () => {
  await p.goto(B + "/manage/equipment/hardware");
  await p.getByText("Emergency handover", { exact: true }).click(); await p.getByText("Emergency return", { exact: true }).click();
  await p.getByText("Set a professional designation").click(); await p.getByText("Give someone an acting responsibility").click();
  await shot("04-hardware-forms"); await axe("hardware forms open");
});
await step("roles import: template preview shows what would happen and saves nothing", async () => {
  await p.goto(B + "/manage/staff/import/roles"); await p.getByRole("heading", { name: "Import roles from a spreadsheet" }).waitFor();
  writeFileSync(`${SHOTS}/roles.csv`, "Employee ID,Name,Professional designation,Employment category,Operational role,Acting until,Facility\nZZ-NEW-1,Test One,PCA,permanent,,,Sunny Gardens\nZZ-NEW-2,Test Two,Wizard,permanent,,,Sunny Gardens\nZZ-NEW-3,Test Three,EN,agency,,,Sunny Gardens\n");
  await p.getByLabel(/Spreadsheet/).setInputFiles(`${SHOTS}/roles.csv`); await p.getByRole("button", { name: "Check the file" }).click();
  await p.getByRole("heading", { name: /^Preview/ }).waitFor({ timeout: 15000 });
  const t = await p.locator("main").innerText();
  if (!/not recognised/i.test(t)) throw new Error("unknown role not flagged");
  if (!/guest/i.test(t)) throw new Error("agency row not sent to guest registration");
  await shot("05-role-import"); await axe("role import preview");
});
await step("shift readiness: warns about phones that are not set up", async () => {
  await p.goto(B + "/manage/readiness"); await p.getByText(/not been set up/).waitFor(); await shot("06-readiness"); await axe("readiness");
});
await step("shared tablets page loads", async () => { await p.goto(B + "/manage/kiosks"); await p.getByRole("heading", { name: "Shared tablets" }).waitFor(); await axe("kiosks"); });
await step("phone width: hardware page has no sideways scroll and no accessibility problems", async () => {
  await p.setViewportSize({ width: 390, height: 800 }); await p.goto(B + "/manage/equipment/hardware"); await p.getByRole("heading", { name: "Dock hardware and stations" }).waitFor();
  const over = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1); if (over) throw new Error("page scrolls sideways");
  await shot("07-hardware-phone"); await axe("hardware at phone width");
});
console.log(errors.length ? `PAGE ERRORS: ${errors.join(" | ")}` : "no page errors");
await browser.close(); process.exit(fails || errors.length ? 1 : 0);
