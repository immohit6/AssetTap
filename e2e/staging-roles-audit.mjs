/**
 * Role, isolation and action checks against a STAGING Supabase project (never production), using a fictional organisation.
 * Part A (API, real user tokens): what each role can read and change, and that nothing leaks across facilities or organisations.
 * Part B (browser): every /manage page as the limited roles, and /platform as a non-platform user and as a platform administrator.
 * It writes a handful of fictional records (equipment, a staff member) and reports each check as PASS or FAIL.
 *
 *   APP_BASE=http://localhost:3100 SUPABASE_URL=... SUPABASE_ANON_KEY=... QA_PASSWORD=... QA_ORG=<uuid> QA_FAC_A=<uuid> QA_FAC_B=<uuid> \
 *   OTHER_ORG_ASSET_FACILITY=<uuid of a facility in another org> PLATFORM_TOTP_SECRET=... node e2e/staging-roles-audit.mjs [out.json]
 */
import { writeFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { totp } from "./totp.mjs";

const need = (k) => { const v = process.env[k]; if (!v) { console.error("Set " + k); process.exit(1); } return v; };
const U = need("SUPABASE_URL"), K = need("SUPABASE_ANON_KEY"), PW = need("QA_PASSWORD");
const ORG = need("QA_ORG"), FA = need("QA_FAC_A"), FB = need("QA_FAC_B"), OTHER_FAC = need("OTHER_ORG_ASSET_FACILITY");
const B = process.env.APP_BASE ?? "http://localhost:3100";
const OUT = process.argv[2] ?? "roles-audit.json";
const checks = [];
const check = (name, ok, detail = "") => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " | " + detail : ""}`); };

async function signIn(email, totpSecret) {
  const hd = (t) => ({ apikey: K, "content-type": "application/json", ...(t ? { authorization: "Bearer " + t } : {}) });
  const r = await fetch(U + "/auth/v1/token?grant_type=password", { method: "POST", headers: hd(), body: JSON.stringify({ email, password: PW }) });
  const j = await r.json(); if (!j.access_token) throw new Error("sign-in failed for " + email);
  if (!totpSecret) return j.access_token;
  // Owners and administrators finish two-step sign-in: answer the authenticator challenge to reach the higher assurance level.
  const factors = await (await fetch(U + "/auth/v1/factors", { headers: hd(j.access_token) })).json().catch(() => null);
  const me = await (await fetch(U + "/auth/v1/user", { headers: hd(j.access_token) })).json();
  const fid = me.factors?.find((f) => f.status === "verified")?.id; if (!fid) throw new Error("no verified authenticator for " + email);
  const ch = await (await fetch(U + `/auth/v1/factors/${fid}/challenge`, { method: "POST", headers: hd(j.access_token), body: "{}" })).json();
  const v = await (await fetch(U + `/auth/v1/factors/${fid}/verify`, { method: "POST", headers: hd(j.access_token), body: JSON.stringify({ challenge_id: ch.id, code: totp(totpSecret) }) })).json();
  if (!v.access_token) throw new Error("two-step code refused for " + email); void factors; return v.access_token;
}
const api = (tok) => async (path, init = {}) => {
  const r = await fetch(U + path, { ...init, headers: { apikey: K, authorization: "Bearer " + (tok ?? K), "content-type": "application/json", ...(init.headers ?? {}) } });
  let body = null; try { body = await r.json(); } catch { /* empty */ }
  return { status: r.status, body };
};
const rpc = (a, fn, args) => a("/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
const denied = (r) => r.status >= 400 && r.status < 500;

// ---------- Part A: API checks ----------
const owner = api(await signIn("qa-owner@example.test", need("OWNER_TOTP_SECRET")));
const fm = api(await signIn("qa-fm@example.test"));
const viewer = api(await signIn("qa-viewer@example.test"));
const anon = api(null);
const tag = Date.now().toString(36);

// Reads
const fmAssets = await fm("/rest/v1/assets?select=id,facility_id");
check("facility manager sees only their facility's equipment", fmAssets.status === 200 && fmAssets.body.length >= 2 && fmAssets.body.every((x) => x.facility_id === FA), `rows=${fmAssets.body?.length}`);
const fmFacs = await fm("/rest/v1/facilities?select=id");
check("facility manager sees only their facility", fmFacs.status === 200 && fmFacs.body.length === 1 && fmFacs.body[0].id === FA, `rows=${fmFacs.body?.length}`);
const ownAssets = await owner("/rest/v1/assets?select=id,facility_id");
check("owner sees both facilities' equipment", ownAssets.status === 200 && ownAssets.body.length >= 3 && ownAssets.body.some((x) => x.facility_id === FB), `rows=${ownAssets.body?.length}`);
const fmEvents = await fm("/rest/v1/asset_events?select=id,facility_id");
check("facility manager sees no other facility's history", fmEvents.status === 200 && fmEvents.body.every((x) => x.facility_id === FA));
const anonAssets = await anon("/rest/v1/assets?select=id");
check("signed-out request reads nothing", denied(anonAssets) || (anonAssets.status === 200 && anonAssets.body.length === 0), `status=${anonAssets.status}`);
const fmOtherOrg = await fm("/rest/v1/facilities?select=id&id=eq." + OTHER_FAC);
check("facility manager cannot read another organisation's facility", fmOtherOrg.status === 200 && fmOtherOrg.body.length === 0);
const vwAssets = await viewer("/rest/v1/assets?select=id");
check("viewer can read their facility's equipment", vwAssets.status === 200 && vwAssets.body.length >= 2, `rows=${vwAssets.body?.length}`);

// Direct writes are never allowed for any role
for (const [who, a] of [["owner", owner], ["facility manager", fm], ["viewer", viewer]]) {
  const w = await a("/rest/v1/assets", { method: "POST", body: JSON.stringify({ org_id: ORG, facility_id: FA, name: "direct", code: "x" }) });
  check(`${who} cannot write the equipment table directly`, denied(w), `status=${w.status}`);
  const d = await a("/rest/v1/asset_events?id=gt.0", { method: "DELETE" });
  check(`${who} cannot delete history`, denied(d) || (d.status < 300 && Array.isArray(d.body) && d.body.length === 0), `status=${d.status}`);
}

// Permitted and forbidden actions through the manager functions
const addA = await rpc(fm, "create_asset", { p_facility_id: FA, p_name: "FM phone " + tag, p_category: "Test" });
check("facility manager can add equipment in their facility", addA.status < 300, `status=${addA.status}`);
const addB = await rpc(fm, "create_asset", { p_facility_id: FB, p_name: "FM phone B " + tag, p_category: "Test" });
check("facility manager cannot add equipment in another facility", denied(addB), `status=${addB.status}`);
const vwAdd = await rpc(viewer, "create_asset", { p_facility_id: FA, p_name: "Viewer phone " + tag, p_category: "Test" });
check("viewer cannot add equipment", denied(vwAdd), `status=${vwAdd.status}`);
const fmStaffB = await rpc(fm, "create_staff", { p_facility_id: FB, p_display_name: "Fictional Staff B", p_employee_ref: "fb" + tag, p_setup_hash: "a".repeat(64) });
check("facility manager cannot add staff in another facility", fmStaffB.status === 403, `status=${fmStaffB.status} ${String(fmStaffB.body?.message ?? "").slice(0, 80)}`);
const ownStaff = await rpc(owner, "create_staff", { p_facility_id: FA, p_display_name: "Fictional Nurse " + tag, p_employee_ref: "qa" + tag, p_setup_hash: "b".repeat(64) });
check("owner can add a staff member", ownStaff.status < 300, `status=${ownStaff.status} ${String(ownStaff.body?.message ?? "").slice(0, 100)}`);
const fmPolicyB = await rpc(fm, "set_facility_shift_policy", { p_facility_id: FB, p_early_minutes: 10, p_out_of_shift_policy: "block" });
check("facility manager cannot change another facility's shift policy", denied(fmPolicyB), `status=${fmPolicyB.status}`);
const vwPolicy = await rpc(viewer, "set_facility_shift_policy", { p_facility_id: FA, p_early_minutes: 10, p_out_of_shift_policy: "block" });
check("viewer cannot change the shift policy", denied(vwPolicy), `status=${vwPolicy.status}`);
const ownPolicy = await rpc(owner, "set_facility_shift_policy", { p_facility_id: FA, p_early_minutes: 20, p_out_of_shift_policy: "block" });
check("owner can change the shift policy", ownPolicy.status < 300, `status=${ownPolicy.status}`);
const readBack = await owner("/rest/v1/facilities?select=early_collect_minutes,out_of_shift_policy&id=eq." + FA);
check("shift policy change was saved", readBack.body?.[0]?.early_collect_minutes === 20 && readBack.body?.[0]?.out_of_shift_policy === "block", JSON.stringify(readBack.body?.[0]));
const badEarly = await rpc(owner, "set_facility_shift_policy", { p_facility_id: FA, p_early_minutes: 999, p_out_of_shift_policy: "block" });
check("invalid early-collection value is refused", denied(badEarly), `status=${badEarly.status}`);
const audit = await owner("/rest/v1/audit_log?select=action&action=eq.facility_rules_changed&order=created_at.desc&limit=1");
check("the shift policy change is in the audit log", audit.status === 200 && audit.body?.length === 1);
const delAudit = await owner("/rest/v1/audit_log?id=gt.0", { method: "DELETE" });
check("owner cannot delete audit records", denied(delAudit) || (delAudit.status < 300 && Array.isArray(delAudit.body) && delAudit.body.length === 0), `status=${delAudit.status}`);
// Staff-only functions are not callable by any signed-in manager
const staffArgs = { p_action: "collect", p_employee_ref: "x", p_pin_hash: "x", p_idempotency_key: "k" + tag, p_source_key: "x", p_qr_token: null, p_kiosk_id: null, p_asset_id: null, p_note: null, p_to_ref: null, p_shift_choice: null };
for (const [who, a] of [["owner", owner], ["facility manager", fm], ["signed-out visitor", anon]]) {
  const r = await rpc(a, "perform_asset_action", staffArgs);
  check(`collect/return function is not callable by a ${who}`, r.status === 401 || r.status === 403, `status=${r.status} ${String(r.body?.message ?? "").slice(0, 60)}`);
}

// ---------- Part B: browser ----------
function staticRoutes(dir = "app", base = "") {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name.startsWith("[") || name === "api") continue;
      out.push(...staticRoutes(p, base + (/^\(.*\)$/.test(name) ? "" : "/" + name)));
    } else if (name === "page.tsx") out.push(base || "/");
  }
  return out;
}
const all = [...new Set(staticRoutes())];
const manageRoutes = all.filter((r) => r.startsWith("/manage")).sort();
const platformRoutes = all.filter((r) => r.startsWith("/platform") && !/\/(login|mfa)$/.test(r)).sort();

const browser = await chromium.launch();
async function session(email, totpSecret, loginPath = "/login") {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; page.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(B + loginPath);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(PW);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL((u) => !/\/(login)/.test(u.pathname), { timeout: 30000 }).catch(() => {});
  await page.goto(B + (loginPath.startsWith("/platform") ? "/platform" : "/manage"), { waitUntil: "networkidle" });
  if (/\/mfa/.test(page.url()) && !totpSecret) {
    // Optional two-step offer for customer managers: choose "Set up later".
    const later = page.getByRole("button", { name: "Set up later" });
    if (await later.count()) { await later.click(); await page.waitForURL((u) => !/\/mfa/.test(u.pathname), { timeout: 30000 }).catch(() => {}); }
  }
  if (/\/mfa/.test(page.url())) {
    if (!totpSecret) throw new Error("two-step code needed for " + email);
    await page.locator("#code").fill(totp(totpSecret));
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL((u) => !/\/mfa/.test(u.pathname), { timeout: 30000 });
  }
  return { ctx, page, errs };
}
async function sweep(label, s, routes, expectAllowed) {
  const rows = [];
  for (const route of routes) {
    s.errs.length = 0;
    let status = 0, error = null;
    try { const r = await s.page.goto(B + route, { waitUntil: "networkidle", timeout: 45000 }); status = r?.status() ?? 0; } catch (e) { error = String(e).split("\n")[0]; }
    const finalPath = new URL(s.page.url()).pathname;
    const body = (await s.page.locator("body").innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
    const broken = status >= 500 || /application error|internal server error|something went wrong/i.test(body.slice(0, 500));
    const blocked = finalPath !== route || status === 403 || status === 404 || /not allowed|don.t have permission|no access|not available to your role|can.t find that page|is for owners and administrators/i.test(body.slice(0, 500));
    let axe = [];
    if (!blocked) { try { axe = (await new AxeBuilder({ page: s.page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => v.id); } catch { axe = ["axe-failed"]; } }
    rows.push({ route, status, finalPath, blocked, broken, axe, error, pageErrors: [...s.errs] });
    console.log(`  ${label} ${status || "ERR"} ${route}${finalPath !== route ? " -> " + finalPath : ""}${blocked ? " [blocked]" : ""}${broken ? " [BROKEN]" : ""}${axe.length ? " axe:" + axe.join(",") : ""}`);
  }
  check(`${label}: no page errors or server errors`, rows.every((r) => !r.broken && !r.error && r.pageErrors.length === 0), rows.filter((r) => r.broken || r.error || r.pageErrors.length).map((r) => r.route).join(" "));
  check(`${label}: no accessibility violations on pages shown`, rows.every((r) => r.axe.length === 0), rows.filter((r) => r.axe.length).map((r) => r.route + ":" + r.axe.join("+")).join(" "));
  if (expectAllowed === false) check(`${label}: every page is refused`, rows.every((r) => r.blocked), rows.filter((r) => !r.blocked).map((r) => r.route).join(" "));
  return rows;
}

const results = { checks, sweeps: {} };
const fmS = await session("qa-fm@example.test");
results.sweeps.facilityManagerManage = await sweep("facility manager /manage", fmS, manageRoutes, true);
results.sweeps.facilityManagerPlatform = await sweep("facility manager /platform", fmS, platformRoutes, false);
const vwS = await session("qa-viewer@example.test");
results.sweeps.viewerManage = await sweep("viewer /manage", vwS, manageRoutes, true);
// The forbidden pages of the limited roles: what they are allowed to see must be a strict subset of the owner's.
const ownS = await session("qa-owner@example.test", process.env.OWNER_TOTP_SECRET);
results.sweeps.ownerManage = await sweep("owner /manage", ownS, manageRoutes, true);
const fmOk = new Set(results.sweeps.facilityManagerManage.filter((r) => !r.blocked).map((r) => r.route));
const vwOk = new Set(results.sweeps.viewerManage.filter((r) => !r.blocked).map((r) => r.route));
const ownOk = new Set(results.sweeps.ownerManage.filter((r) => !r.blocked).map((r) => r.route));
check("viewer can open no page the facility manager cannot", [...vwOk].every((r) => fmOk.has(r)), [...vwOk].filter((r) => !fmOk.has(r)).join(" "));
check("facility manager can open no page the owner cannot", [...fmOk].every((r) => ownOk.has(r)), [...fmOk].filter((r) => !ownOk.has(r)).join(" "));
console.log("  pages hidden from facility manager:", manageRoutes.filter((r) => !fmOk.has(r)).join(" ") || "none");
console.log("  pages hidden from viewer:", manageRoutes.filter((r) => !vwOk.has(r)).join(" ") || "none");

if (process.env.PLATFORM_TOTP_SECRET) {
  const plS = await session("qa-platform@example.test", process.env.PLATFORM_TOTP_SECRET, "/platform/login");
  results.sweeps.platformAdmin = await sweep("platform admin /platform", plS, platformRoutes, true);
  const ownerPlatform = await session("qa-owner@example.test", process.env.OWNER_TOTP_SECRET);
  results.sweeps.ownerOnPlatform = await sweep("organisation owner /platform", ownerPlatform, platformRoutes, false);
}
await browser.close();
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed`);
for (const f of failed) console.log("FAILED:", f.name, "|", f.detail);
writeFileSync(OUT, JSON.stringify(results, null, 2));
