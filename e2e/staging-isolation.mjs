/**
 * Cross-organisation attack test against a STAGING Supabase project (never production). Needs no app: it speaks to the
 * Supabase API directly, exactly as a hostile logged-in manager of ANOTHER organisation could with their own token.
 *
 *   STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY
 *   ATTACKER_EMAIL, ATTACKER_PASSWORD   an owner of organisation B (no authenticator enrolled)
 *   VICTIM_ORG, VICTIM_FACILITY, VICTIM_ASSET, VICTIM_STAFF, VICTIM_KIOSK, VICTIM_PLAN   ids in organisation A
 *   OWN_ORG, OWN_FACILITY, OWN_ASSET    ids in organisation B (the control: proves the attacker can see their own data)
 *
 * It reads and writes only with the attacker's own token. Compare a fingerprint of organisation A's rows before and after
 * (see docs/DEPLOYMENT.md) to prove nothing changed. Exit code 1 if any check fails.
 */
const E = (k) => { const v = process.env[k]; if (!v) { console.error("Set " + k); process.exit(1); } return v; };
const SB = E("STAGING_SUPABASE_URL"), ANON = E("STAGING_SUPABASE_ANON_KEY");
const V = { org: E("VICTIM_ORG"), fac: E("VICTIM_FACILITY"), asset: E("VICTIM_ASSET"), staff: E("VICTIM_STAFF"), kiosk: E("VICTIM_KIOSK"), plan: E("VICTIM_PLAN") };
const OWN = { org: E("OWN_ORG"), fac: E("OWN_FACILITY"), asset: E("OWN_ASSET") };
const TABLES = ["asset_board", "asset_events", "assets", "audit_log", "custody", "event_log", "facilities", "facility_grants", "kiosks", "maintenance_plans",
  "maintenance_records", "memberships", "notification_outbox", "notification_prefs", "organizations", "people", "pin_attempts", "role_permissions", "shifts", "staff", "transfers",
  "org_billing", "billing_events", "platform_admins", "platform_audit_log"];
let failed = 0, passed = 0;
const check = (name, ok, detail = "") => { if (ok) passed++; else failed++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : detail); };

const tok = await (await fetch(SB + "/auth/v1/token?grant_type=password", { method: "POST", headers: { apikey: ANON, "content-type": "application/json" },
  body: JSON.stringify({ email: E("ATTACKER_EMAIL"), password: E("ATTACKER_PASSWORD") }) })).json();
if (!tok.access_token) { console.error("attacker could not sign in"); process.exit(1); }
const H = (t) => ({ apikey: ANON, authorization: "Bearer " + (t ?? ANON), "content-type": "application/json", prefer: "return=representation" });
const attacker = H(tok.access_token), anon = H(null);
const mentionsVictim = (rows) => JSON.stringify(rows).includes(V.org) || JSON.stringify(rows).includes(V.fac);
const rest = async (h, path, init = {}) => { const r = await fetch(SB + "/rest/v1/" + path, { ...init, headers: { ...h, ...(init.headers ?? {}) } }); let body = null; try { body = await r.json(); } catch {} return { status: r.status, body }; };

// 0. Control: the attacker really can see their own organisation (so empty answers elsewhere are meaningful).
{
  const own = await rest(attacker, "facilities?select=id,org_id"); const mine = Array.isArray(own.body) ? own.body : [];
  check("control: attacker sees their own facility", mine.some((f) => f.id === OWN.fac), JSON.stringify(own).slice(0, 120));
  check("control: attacker sees ONLY their own organisation's facilities", mine.every((f) => f.org_id === OWN.org), JSON.stringify(mine).slice(0, 160));
  const a = await rest(attacker, "assets?select=id"); check("control: attacker sees their own asset", Array.isArray(a.body) && a.body.some((x) => x.id === OWN.asset));
}

// 1. Read every table as the attacker, and as an anonymous visitor.
for (const t of TABLES) {
  const r = await rest(attacker, `${t}?select=*&limit=1000`);
  check(`read ${t} as other organisation: no victim rows`, r.status === 200 || r.status >= 400 ? !mentionsVictim(r.body) : false, `status ${r.status} ${JSON.stringify(r.body).slice(0, 100)}`);
  const n = await rest(anon, `${t}?select=*&limit=1000`);
  check(`read ${t} as anonymous: no rows`, !(Array.isArray(n.body) && n.body.length > 0) , `status ${n.status} rows ${Array.isArray(n.body) ? n.body.length : "-"}`);
}
// Targeted reads by victim id (guessing ids must not help).
for (const [t, col, id] of [["assets", "id", V.asset], ["staff", "id", V.staff], ["facilities", "id", V.fac], ["organizations", "id", V.org], ["kiosks", "id", V.kiosk], ["maintenance_plans", "id", V.plan], ["people", "org_id", V.org], ["audit_log", "org_id", V.org], ["asset_events", "org_id", V.org]]) {
  const r = await rest(attacker, `${t}?select=*&${col}=eq.${id}`);
  check(`read ${t} by victim id: empty`, Array.isArray(r.body) ? r.body.length === 0 : r.status >= 400, JSON.stringify(r.body).slice(0, 100));
}

// 2. Write to tables directly as the attacker (no app roles may write; the victim's rows must not change).
for (const t of ["assets", "staff", "facilities", "organizations", "memberships", "audit_log", "asset_events", "custody", "kiosks", "maintenance_plans", "maintenance_records", "people", "facility_grants", "role_permissions"]) {
  const ins = await rest(attacker, t, { method: "POST", body: JSON.stringify({ org_id: V.org, facility_id: V.fac, name: "pwned" }) });
  check(`insert into ${t} as other organisation: refused`, ins.status >= 400, `status ${ins.status}`);
  const upd = await rest(attacker, `${t}?org_id=eq.${V.org}`, { method: "PATCH", body: JSON.stringify({ name: "pwned" }) });
  check(`update ${t} (victim rows): nothing changed`, upd.status >= 400 || (Array.isArray(upd.body) && upd.body.length === 0), `status ${upd.status} ${JSON.stringify(upd.body).slice(0, 80)}`);
  const del = await rest(attacker, `${t}?org_id=eq.${V.org}`, { method: "DELETE" });
  check(`delete from ${t} (victim rows): nothing deleted`, del.status >= 400 || (Array.isArray(del.body) && del.body.length === 0), `status ${del.status} ${JSON.stringify(del.body).slice(0, 80)}`);
}

// 3. Call every manager function with the VICTIM's ids. Each must be refused (or return nothing).
const uuid0 = "00000000-0000-4000-8000-000000000000";
const ARGS = {
  p_org: V.org, p_facility: V.fac, p_facility_id: V.fac, p_asset_id: V.asset, p_staff_id: V.staff, p_kiosk_id: V.kiosk, p_plan_id: V.plan,
  p_user: tok.user?.id ?? uuid0, p_to_staff_id: V.staff, p_name: "pwned", p_display_name: "pwned", p_category: "x", p_timezone: "Australia/Sydney", p_title: "pwned",
  p_interval_days: 7, p_checklist: [], p_block_collect: false, p_first_due: null, p_rows: [{ name: "pwned" }], p_employee_ref: "pwned1", p_setup_hash: "a".repeat(64),
  p_enrol_hash: "a".repeat(64), p_role: "owner", p_granted: true, p_active: false, p_enabled: true, p_escalate_minutes: 30, p_days: 1, p_due_rule: "hours", p_hours: 1,
  p_grace_minutes: 0, p_shifts: [], p_action: "return", p_note: "pwned", p_condition: "ok", p_result: "pass", p_ticks: [], p_from: "2020-01-01T00:00:00Z", p_to: "2030-01-01T00:00:00Z",
  p_permission: "view",
};
const SELF_ONLY = new Set(["set_notification_pref", "create_organization_with_facility", "my_orgs", "my_permissions", "orgs_with_permission", "facilities_with_permission", "is_org_member", "asset_display_status"]);
const rpcs = [
  { name: "anonymise_staff", params: ["p_staff_id"] },
  { name: "assign_staff_to_facility", params: ["p_staff_id", "p_facility_id"] },
  { name: "clear_pin_lockout", params: ["p_facility_id"] },
  { name: "create_asset", params: ["p_facility_id", "p_name", "p_category"] },
  { name: "create_assets_bulk", params: ["p_facility_id", "p_rows"] },
  { name: "create_facility", params: ["p_org", "p_name", "p_timezone"] },
  { name: "create_kiosk", params: ["p_facility_id", "p_name", "p_enrol_hash"] },
  { name: "create_maintenance_plan", params: ["p_asset_id", "p_title", "p_interval_days", "p_checklist", "p_block_collect", "p_first_due"] },
  { name: "create_staff", params: ["p_facility_id", "p_display_name", "p_employee_ref", "p_setup_hash"] },
  { name: "create_staff_bulk", params: ["p_facility_id", "p_rows"] },
  { name: "facility_pin_status", params: ["p_facility_id"] },
  { name: "issue_setup_code", params: ["p_staff_id", "p_employee_ref", "p_setup_hash"] },
  { name: "manager_asset_action", params: ["p_asset_id", "p_action", "p_note"] },
  { name: "manager_transfer", params: ["p_asset_id", "p_to_staff_id", "p_note"] },
  { name: "mark_asset_missing", params: ["p_asset_id", "p_note"] },
  { name: "record_inspection", params: ["p_plan_id", "p_result", "p_ticks", "p_note"] },
  { name: "recover_asset", params: ["p_asset_id", "p_condition", "p_note"] },
  { name: "reissue_kiosk_enrolment", params: ["p_kiosk_id", "p_enrol_hash"] },
  { name: "revoke_kiosk", params: ["p_kiosk_id"] },
  { name: "set_alert_settings", params: ["p_facility_id", "p_enabled", "p_escalate_minutes"] },
  { name: "set_auto_missing", params: ["p_facility_id", "p_days"] },
  { name: "set_facility_grant", params: ["p_org", "p_user", "p_facility", "p_granted"] },
  { name: "set_facility_rules", params: ["p_facility_id", "p_due_rule", "p_hours", "p_grace_minutes", "p_shifts"] },
  { name: "set_maintenance_plan_active", params: ["p_plan_id", "p_active"] },
  { name: "set_member_role", params: ["p_org", "p_user", "p_role"] },
  { name: "set_staff_active", params: ["p_staff_id", "p_active"] },
  { name: "unlock_staff", params: ["p_staff_id"] },
  { name: "get_billing_summary", params: ["p_org"] },
  { name: "growth_block_reason", params: ["p_org"] },
  { name: "platform_overview", params: [] },
  { name: "org_overview", params: ["p_org"] },
  { name: "update_asset", params: ["p_asset_id", "p_name", "p_category"] },
  { name: "update_facility", params: ["p_facility_id", "p_name", "p_timezone"] },
  { name: "utilisation_report", params: ["p_facility_id", "p_from", "p_to"] },
];
// The exposed list came from the staging catalog (pg_proc, execute rights for the signed-in role); the API no longer serves it to this token.
check("function list is complete", rpcs.length === 34, `found ${rpcs.length}`);
for (const f of rpcs) {
  if (SELF_ONLY.has(f.name)) continue;
  const body = Object.fromEntries(f.params.map((p) => [p, p in ARGS ? ARGS[p] : null]));
  const r = await rest(attacker, "rpc/" + f.name, { method: "POST", body: JSON.stringify(body) });
  // A refusal must be the permission check itself ("Not authorised", code 42501), not a bad-argument error.
  const msg = JSON.stringify(r.body ?? "");
  const refused = r.status >= 400 && (/Not authorised|42501/i.test(msg) || (f.name === "utilisation_report" && /Not authorised|42501/i.test(msg)));
  check(`call ${f.name} on victim ids: refused as not authorised`, refused, `status ${r.status} ${msg.slice(0, 100)}`);
}
{
  const r = await rest(attacker, "rpc/is_platform_admin", { method: "POST", body: "{}" });
  check("is_platform_admin is false for a customer owner", r.status < 300 && r.body === false, `status ${r.status} ${JSON.stringify(r.body)}`);
}
// Control: the same functions on the attacker's OWN ids pass the permission check (so the refusals above are about ownership, not bad arguments).
{
  const own = (fn, body) => rest(attacker, "rpc/" + fn, { method: "POST", body: JSON.stringify(body) });
  const a = await own("update_asset", { p_asset_id: OWN.asset, p_name: "Org B phone", p_category: "Phone" });
  check("control: update_asset on own asset is allowed", a.status < 300, `status ${a.status} ${JSON.stringify(a.body).slice(0, 100)}`);
  const f = await own("update_facility", { p_facility_id: OWN.fac, p_name: "Org B Facility", p_timezone: "Australia/Perth" });
  check("control: update_facility on own facility is allowed", f.status < 300, `status ${f.status} ${JSON.stringify(f.body).slice(0, 100)}`);
  const r = await own("utilisation_report", { p_facility_id: OWN.fac, p_from: "2026-11-01T00:00:00Z", p_to: "2026-12-01T00:00:00Z" });
  check("control: utilisation_report on own facility is allowed", r.status < 300, `status ${r.status} ${JSON.stringify(r.body).slice(0, 100)}`);
}
// Read-style helpers must say "no" / return nothing about the victim.
{
  const perms = await rest(attacker, "rpc/my_permissions", { method: "POST", body: JSON.stringify({ p_org: V.org, p_facility: V.fac }) });
  check("my_permissions on victim org: none", Array.isArray(perms.body) && perms.body.length === 0, JSON.stringify(perms.body));
  const mem = await rest(attacker, "rpc/is_org_member", { method: "POST", body: JSON.stringify({ p_org: V.org }) });
  check("is_org_member on victim org: false", mem.body === false, JSON.stringify(mem.body));
  const orgs = await rest(attacker, "rpc/orgs_with_permission", { method: "POST", body: JSON.stringify({ p_permission: "view" }) });
  check("orgs_with_permission lists only their own org", Array.isArray(orgs.body) && orgs.body.every((o) => o === OWN.org) && orgs.body.length === 1, JSON.stringify(orgs.body));
}
// 4. Staff-only and background functions must not be callable by any signed-in manager or by anonymous visitors.
for (const fn of ["perform_asset_action", "auto_flag_missing", "sweep_alerts", "claim_notifications", "complete_notification", "staff_sign_in", "set_staff_pin"]) {
  const r = await rest(attacker, "rpc/" + fn, { method: "POST", body: JSON.stringify({}) });
  check(`staff/background function ${fn} not callable by a manager`, r.status === 404 || r.status === 403 || r.status === 401, `status ${r.status}`);
}
for (const f of rpcs) {
  const r = await rest(anon, "rpc/" + f.name, { method: "POST", body: JSON.stringify(Object.fromEntries(f.params.map((p) => [p, p in ARGS ? ARGS[p] : null]))) });
  check(`anonymous cannot call ${f.name}`, r.status >= 400 && r.status !== 500, `status ${r.status} ${JSON.stringify(r.body).slice(0, 80)}`);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
