/**
 * Browser check of the operator "Set up a client" page, the Team page and the maintenance/manager roles against STAGING (never production).
 * Needs the app built and running against staging (public key only) and five fictional staging accounts (all with the same password):
 *   roles-op@example.test (listed in platform_admins), roles-admin@, roles-tech@, roles-coord@, roles-mgr@ (all @example.test).
 * PHASE=A  operator enrols an authenticator, tries bad input, then sets up a client for roles-admin@ and looks at its Team page.
 * (between A and B, as support would: add tech, coord and mgr to the client as plain viewers, and add a few items with a fault, by SQL)
 * PHASE=B  administrator enrols an authenticator, sees the owner, gives the three people roles and facility access on the Team page.
 * PHASE=C  technician, coordinator and manager each sign in and are checked for what they can and cannot reach.
 * Env: ROLES_PASSWORD, SECRETS_DIR (where authenticator keys are kept, outside the repository), optional APP_BASE.
 * Also runs axe (WCAG 2 A/AA) on the pages visited.
 */
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { totp } from "./totp.mjs";

const PW = process.env.ROLES_PASSWORD, DIR = process.env.SECRETS_DIR, PHASE = process.env.PHASE;
const B = process.env.APP_BASE ?? "http://localhost:3100";
if (!PW || !DIR || !PHASE) { console.error("Set ROLES_PASSWORD, SECRETS_DIR and PHASE (A, B or C)"); process.exit(1); }
const b = await chromium.launch();
let failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = async (name, fn) => { try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, String(e).split("\n")[0].slice(0, 300)); } };
const axe = async (p) => { const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa"]).analyze(); if (r.violations.length) throw new Error("axe: " + r.violations.map((v) => v.id).join(",")); };
const main = (p) => p.locator("main").innerText();
const expect = (c, msg) => { if (!c) throw new Error(msg); };

async function signIn(who) {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await p.goto(B + "/login"); await p.getByLabel(/email/i).fill(`roles-${who}@example.test`); await p.getByLabel(/password/i).fill(PW);
  await p.getByRole("button", { name: /log in|sign in/i }).click(); await p.waitForURL((u) => !/\/login$/.test(u.pathname), { timeout: 30000 }); await p.waitForLoadState("domcontentloaded"); await sleep(1500);
  return p;
}
async function enrol(p, who) {
  await p.goto(B + "/mfa"); await p.waitForLoadState("load");   // an operator with no organisation is sent to "set up your organisation" first, so go to the code page directly
  await p.getByRole("button", { name: "Set up authenticator app" }).click();
  await p.getByText("Can't scan?").click();
  const secret = (await p.getByTestId("mfa-secret").innerText()).trim();
  writeFileSync(`${DIR}/${who}.secret`, secret);
  await p.locator("#code").fill(totp(secret)); await p.getByRole("button", { name: "Finish set-up" }).click();
  await p.waitForURL((u) => !/\/mfa$/.test(u.pathname), { timeout: 20000 });
}
async function challenge(p, who) {
  const secret = readFileSync(`${DIR}/${who}.secret`, "utf8").trim();
  await p.waitForURL(/\/mfa$/, { timeout: 15000 });
  await p.locator("#code").fill(totp(secret)); await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForURL((u) => !/\/mfa$/.test(u.pathname), { timeout: 20000 });
}

if (PHASE === "A") {
  const p = await signIn("op");
  await check("an operator with no organisation of their own is sent to the organisation screen (so set-up is opened directly)", async () => { expect(/\/onboarding$/.test(p.url()), p.url()); });
  await check("operator finishes authenticator set-up", async () => { await enrol(p, "op"); });
  await check("operator page shows the Set up a client button", async () => {
    await p.goto(B + "/platform"); await p.waitForLoadState("load");
    expect(await p.getByRole("link", { name: "Set up a client" }).count() === 1, "no button");
    await axe(p); });
  await check("set-up page opens and has no accessibility problems", async () => {
    await p.getByRole("link", { name: "Set up a client" }).click(); await p.waitForURL(/clients\/new/);
    expect((await main(p)).includes("sign up first"), "missing guidance"); await axe(p); });
  const fill = async (org, fac, email) => {
    await p.goto(B + "/platform/clients/new"); await p.waitForLoadState("load");   // fresh page each time, so an old result can't be mistaken for the new one
    await p.getByLabel("Client (organisation) name").fill(org); await p.getByLabel("First facility").fill(fac); await p.getByLabel(/Administrator's e-mail/).fill(email);
    await p.getByRole("button", { name: "Set up client" }).click();
    await p.waitForURL((u) => u.search.includes("error=") || u.pathname === "/platform", { timeout: 20000 }); await p.waitForLoadState("load"); };
  await check("an e-mail with no account is refused in plain English", async () => {
    await fill("Roles Check Client", "East Wing", "nobody-here@example.test");
    expect(/No account has that e-mail yet/.test(await main(p)), (await main(p)).slice(0, 200)); });
  await check("the operator cannot name themselves as administrator", async () => {
    await fill("Roles Check Client", "East Wing", "roles-op@example.test");
    expect(/not yourself/.test(await main(p)), (await main(p)).slice(0, 200)); });
  await check("setting up the client for roles-admin works", async () => {
    await fill("Roles Check Client", "East Wing", "roles-admin@example.test");
    expect(/\/platform$/.test(p.url()) && /Client set up/.test(await main(p)), p.url() + " " + (await main(p)).slice(0, 200));
    expect(/Roles Check Client/.test(await main(p)), "client not listed"); await axe(p); });
  await check("naming the same person again is refused (already belongs)", async () => {
    await fill("Another", "Wing", "roles-admin@example.test");
    expect(/already belongs to an organisation/.test(await main(p)), (await main(p)).slice(0, 200)); });
  await check("the operator, now owner, can open the client's Team page and sees both people", async () => {
    await p.goto(B + "/manage/team"); await p.waitForLoadState("load");
    if (/\/mfa$/.test(p.url())) await challenge(p, "op");
    await p.goto(B + "/manage/team"); await p.waitForLoadState("load");
    const t = await main(p); expect(/roles-admin@example.test/.test(t) && /roles-op@example.test/.test(t) && /Owner/.test(t) && /Administrator/.test(t), t.slice(0, 300)); await axe(p); });
}

if (PHASE === "A2") {
  // Re-runnable: the operator is already enrolled and already owns a client, so sign in with the saved code and re-check the refusals.
  const p = await signIn("op");
  await check("operator signs in with the authenticator code", async () => { await challenge(p, "op"); });
  const fill = async (org, fac, email) => {
    await p.goto(B + "/platform/clients/new"); await p.waitForLoadState("load");
    await p.getByLabel("Client (organisation) name").fill(org); await p.getByLabel("First facility").fill(fac); await p.getByLabel(/Administrator's e-mail/).fill(email);
    await p.getByRole("button", { name: "Set up client" }).click();
    await p.waitForURL((u) => u.search.includes("error=") || u.pathname === "/platform", { timeout: 20000 }); await p.waitForLoadState("load"); };
  await check("an e-mail with no account is refused in plain English", async () => { await fill("Probe", "Wing", "nobody-here@example.test"); const t = await main(p); expect(/No account has that e-mail yet/.test(t), t.slice(0, 200)); await axe(p); });
  await check("the operator cannot name themselves as administrator", async () => { await fill("Probe", "Wing", "roles-op@example.test"); const t = await main(p); expect(/not yourself/.test(t), t.slice(0, 200)); });
  await check("someone who already belongs to an organisation is refused", async () => { await fill("Probe", "Wing", "roles-admin@example.test"); const t = await main(p); expect(/already belongs to an organisation/.test(t), t.slice(0, 200)); });
  await check("the new client is listed on the operator page without personal data", async () => {
    await p.goto(B + "/platform"); await p.waitForLoadState("load"); const t = await main(p); expect(/Roles Check Client/.test(t) && !/roles-admin@/.test(t), t.slice(0, 300)); await axe(p); });
}

if (PHASE === "B") {
  const p = await signIn("admin");
  await check("administrator is asked for the second step (set-up the first time, the code after), then lands in the manager pages", async () => {
    if (existsSync(`${DIR}/admin.secret`)) await challenge(p, "admin"); else await enrol(p, "admin");
    expect(/\/manage/.test(p.url()), p.url()); });
  await check("administrator sees the Team link, not the Plan link", async () => {
    await p.goto(B + "/manage"); await p.waitForLoadState("load");
    expect(await p.getByRole("link", { name: "Team", exact: true }).count() === 1, "no Team link");
    expect(await p.getByRole("link", { name: "Plan", exact: true }).count() === 0, "Plan link visible"); });
  await check("Live board offers to print all QR labels", async () => {
    expect(await p.getByRole("link", { name: /Print QR labels for all equipment/ }).count() === 1, "no print button"); });
  await check("Team page: owner is locked, own row is locked, no way to make administrators", async () => {
    await p.goto(B + "/manage/team"); await p.waitForLoadState("load"); const t = await main(p);
    expect(/Only an owner can change an owner or administrator/.test(t) && /You can't change your own role/.test(t), t.slice(0, 400));
    const opts = await p.locator("select[name=role] option").allInnerTexts();
    expect(!opts.includes("Owner") && !opts.includes("Administrator") && opts.includes("Maintenance technician"), JSON.stringify(opts)); await axe(p); });
  const submit = async (button) => {   // click, then wait for the result banner (fresh page before each so an old result is not mistaken for the new one)
    await button.click(); await p.waitForURL(/[?&](ok|error)=/, { timeout: 20000 }); await p.waitForLoadState("load"); };
  const give = async (email, roleLabel) => {
    await p.goto(B + "/manage/team"); await p.waitForLoadState("load");
    const card = p.locator("article", { hasText: email });
    await card.locator("select[name=role]").selectOption({ label: roleLabel });
    await submit(card.getByRole("button", { name: "Save role" }));
    expect(/Role saved/.test(await main(p)), (await main(p)).slice(0, 200));
    await p.goto(B + "/manage/team"); await p.waitForLoadState("load");
    await submit(p.locator("article", { hasText: email }).getByRole("button", { name: "Give access" }).first());
    expect(/Facility access saved/.test(await main(p)), (await main(p)).slice(0, 200)); };
  await check("administrator makes roles-tech a maintenance technician with access to the facility", async () => { await give("roles-tech@example.test", "Maintenance technician"); });
  await check("administrator makes roles-coord a maintenance coordinator with access", async () => { await give("roles-coord@example.test", "Maintenance coordinator"); });
  await check("administrator makes roles-mgr a manager with access", async () => { await give("roles-mgr@example.test", "Manager"); });
  await check("the page now shows the new roles and access", async () => {
    await p.goto(B + "/manage/team"); await p.waitForLoadState("load");
    const t = await main(p); expect(/Maintenance technician/.test(t) && /Maintenance coordinator/.test(t) && /Manager/.test(t) && (t.match(/Has access/g) ?? []).length >= 3, t.slice(0, 500)); await axe(p); });
  await check("equipment list has a tick-all box that ticks every active item", async () => {
    await p.goto(B + "/manage/assets"); await p.waitForLoadState("load");
    const n = await p.locator('input[name="id"]:not(:disabled)').count(); expect(n >= 2, "need items, have " + n);
    await p.getByLabel("Tick all items on this page").check();
    expect(await p.locator('input[name="id"]:checked').count() === n, "not all ticked");
    await p.getByRole("button", { name: /Print labels for ticked items/ }).click(); await p.waitForURL(/labels/); await p.waitForLoadState("load");
    expect((await p.locator(".label-cell").count()) === n, "label count " + (await p.locator(".label-cell").count()) + " vs " + n); });
  await check("administrator cannot see billing (no access)", async () => {
    await p.goto(B + "/manage/billing"); await p.waitForLoadState("load"); const t = await p.locator("body").innerText();
    expect(!/Pilot \(free\)/.test(t), "billing shown to administrator: " + t.slice(0, 200)); });
}

if (PHASE === "C") {
  const only = process.env.ONLY ? process.env.ONLY.split(",") : null;   // e.g. ONLY=coord,mgr to re-run without the technician (who uses up the open repair job)
  const want = (n) => !only || only.includes(n);
  if (want("tech")) {
  const tech = await signIn("tech");
  await check("technician signs in with no authenticator and lands on Jobs", async () => {
    await tech.goto(B + "/manage"); await tech.waitForLoadState("load"); expect(/\/manage\/jobs/.test(tech.url()), tech.url()); });
  await check("technician sees only Jobs in the menu", async () => {
    const links = await tech.locator("header nav a, nav a").allInnerTexts(); expect(links.includes("Jobs") && !links.includes("Staff") && !links.includes("Settings") && !links.includes("Admin log"), JSON.stringify(links)); });
  await check("technician sees the open repair job and no create form", async () => {
    await tech.getByText(/Repair:/).first().waitFor({ timeout: 20000 });
    const t = await main(tech); expect(/Repair:/.test(t) && !/Create job/.test(t), t.slice(0, 300)); await axe(tech); });
  await check("technician is bounced away from Staff, History and Settings", async () => {
    for (const path of ["staff", "history", "settings", "audit", "kiosks"]) { await tech.goto(B + "/manage/" + path); await tech.waitForLoadState("load"); expect(/\/manage\/jobs/.test(tech.url()), path + " -> " + tech.url()); } });
  await check("technician takes the job then marks it repaired", async () => {
    await tech.goto(B + "/manage/jobs"); await tech.getByRole("link", { name: /Repair:/ }).first().click(); await tech.waitForLoadState("load");
    await axe(tech);
    await tech.getByRole("button", { name: "Take this job" }).click(); await tech.waitForLoadState("load"); await sleep(600);
    expect(/Job received|received|You have this job|Mark as repaired/.test(await main(tech)), (await main(tech)).slice(0, 300));
    await tech.getByLabel(/What was done/).fill("Replaced battery"); await tech.getByRole("button", { name: "Mark as repaired" }).click(); await tech.waitForLoadState("load"); await sleep(600);
    expect(/done|Done|finished|completed/i.test(await main(tech)), (await main(tech)).slice(0, 300)); });
  await check("technician finished jobs tab lists it", async () => {
    await tech.goto(B + "/manage/jobs?scope=done"); await tech.getByText(/Repair:/).first().waitFor({ timeout: 20000 }); expect(/Repair:/.test(await main(tech)), (await main(tech)).slice(0, 200)); });

  }
  if (want("coord")) {
  const coord = await signIn("coord");
  await check("coordinator lands on Jobs, can create a job, and sees Inspections", async () => {
    await coord.goto(B + "/manage"); await coord.waitForLoadState("load"); expect(/\/manage\/jobs/.test(coord.url()), coord.url());
    await coord.locator("details summary").filter({ hasText: /Create a job/ }).waitFor({ timeout: 20000 });
    expect(/Create a job|Create job/.test(await main(coord)), "no create form");
    expect(await coord.getByRole("link", { name: "Inspections", exact: true }).count() === 1, "no Inspections link"); await axe(coord); });
  await check("coordinator creates a job assigned to the technician", async () => {
    await coord.locator("details summary").filter({ hasText: /Create a job/ }).click();   // the form sits in a collapsed section
    await coord.locator("#assetId").waitFor({ timeout: 20000 }); await coord.locator("#assetId").selectOption({ index: 1 }); await coord.locator("#title").fill("Check the charger cradle");
    await coord.locator("#assignee").selectOption({ index: 1 }); await coord.getByRole("button", { name: "Create job" }).click(); await coord.waitForLoadState("load"); await sleep(800);
    expect(/Job created|Check the charger cradle/.test(await main(coord)), (await main(coord)).slice(0, 300)); });
  await check("coordinator is still kept away from Staff and Settings", async () => {
    for (const path of ["staff", "settings", "audit"]) { await coord.goto(B + "/manage/" + path); await coord.waitForLoadState("load"); expect(/\/manage\/jobs/.test(coord.url()), path + " -> " + coord.url()); } });

  }
  if (want("mgr")) {
  const mgr = await signIn("mgr");
  await check("manager sees the board with the print button and no Team link", async () => {
    await mgr.goto(B + "/manage"); await mgr.getByRole("link", { name: /Print QR labels/ }).waitFor({ timeout: 20000 }); expect(/\/manage$/.test(mgr.url()), mgr.url());
    expect(await mgr.getByRole("link", { name: "Team", exact: true }).count() === 0, "Team link shown"); expect(await mgr.getByRole("link", { name: /Print QR labels/ }).count() === 1, "no print button"); await axe(mgr); });
  await check("manager is refused the Team page", async () => {
    await mgr.goto(B + "/manage/team"); await mgr.waitForLoadState("load"); expect(!/\/manage\/team$/.test(mgr.url()), mgr.url()); });
  await check("manager can open Staff, Jobs and Inspections without errors", async () => {
    for (const path of ["staff", "jobs", "maintenance", "history"]) { await mgr.goto(B + "/manage/" + path); await mgr.waitForLoadState("load"); expect(new RegExp("/manage/" + path).test(mgr.url()), path + " -> " + mgr.url()); await axe(mgr); } });
  }
}

console.log(failed ? `${failed} FAILED` : "ALL PASSED"); await b.close(); process.exit(failed ? 1 : 0);
