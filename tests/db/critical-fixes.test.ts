/**
 * Critical fixes (migrations 20261231000900 and 20261231001000), against the real migrations:
 * roles and facility isolation, payment before access, platform staff roles, the fresh-code rule,
 * optional customer MFA with recovery through a service administrator, sign-up checks and onboarding.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
interface Claims { aal?: "aal1" | "aal2"; codeMinutesAgo?: number | null }
/** Acts as a signed-in user. `aal2` = signed in with the code; `codeMinutesAgo` puts a totp entry in the token's amr. */
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, c: Claims = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = c.codeMinutesAgo == null ? [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 3600 }]
      : [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 3600 }, { method: "totp", timestamp: Math.floor(Date.now() / 1000) - c.codeMinutesAgo * 60 }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: c.aal ?? "aal1", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const one = async (user: string, sql: string, p: unknown[] = [], c: Claims = {}) => (await as(user, (q) => q(sql, p), c))[0]!.r;
const service = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));

let n = 0;
const newUser = async (tag: string, meta: Record<string, unknown> = {}, confirmed = true) => {
  const id = `f0f0f0f0-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, $4)`,
    [id, `${tag}${n}@example.test`, JSON.stringify(meta), confirmed ? new Date().toISOString() : null]);
  return id;
};
const withFactor = (user: string) => db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [user]);
const activate = (org: string) =>
  db.query(`select public.apply_billing_event('act_' || $1::text, 'customer.subscription.updated', $1::uuid, 'professional', 'active', 'monthly', 'cus_' || $1::text, 'sub_' || $1::text, now() + interval '30 days', now())`, [org]);
const addAsset = (org: string, fac: string, name: string) =>
  db.query<{ id: string }>(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token()) returning id`, [org, fac, name]);

/** A paying customer organisation with two facilities (A and B), each with one item. */
async function paidOrg(tag: string) {
  const owner = await newUser(`${tag}-owner`, { full_name: "Sarah Nguyen", phone: "0412 345 678" });
  const r = (await one(owner, `select public.create_organization_with_facility($1, 'Facility A', 'Australia/Sydney', 12, 'professional', 'monthly') as r`, [`${tag} Care`])) as { org_id: string; facility_id: string };
  await activate(r.org_id);
  const facB = (await db.query<{ id: string }>(`insert into public.facilities (org_id, name, timezone) values ($1, 'Facility B', 'Australia/Sydney') returning id`, [r.org_id])).rows[0]!.id;
  await db.query(`insert into public.facility_entitlements (facility_id, org_id, plan_key, source) select $1, org_id, plan_key, source from public.facility_entitlements where facility_id = $2 on conflict do nothing`, [facB, r.facility_id]).catch(() => undefined);
  const itemA = (await addAsset(r.org_id, r.facility_id, "Radio A")).rows[0]!.id;
  const itemB = (await addAsset(r.org_id, facB, "Radio B")).rows[0]!.id;
  return { owner, org: r.org_id, facA: r.facility_id, facB, itemA, itemB };
}
async function member(org: string, role: string, facilities: string[] = []) {
  const u = await newUser(role);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, org, role]);
  for (const f of facilities) await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [u, org, f]);
  return u;
}
async function platformStaff(role: "owner" | "service_admin") {
  const u = await newUser(`platform-${role}`);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, $2)`, [u, role]);
  await withFactor(u);
  return u;
}
const STAFF: Claims = { aal: "aal2", codeMinutesAgo: 2 };
const STALE: Claims = { aal: "aal2", codeMinutesAgo: 30 };

beforeAll(async () => { db = await createDb(); });
afterAll(async () => { await db.close(); });

describe("Issue 6: roles and facility isolation", () => {
  it("a facility manager sees only the facility they are given (Facility A vs Facility B)", async () => {
    const o = await paidOrg("iso");
    const fm = await member(o.org, "facility_manager", [o.facA]);
    const seen = await as(fm, (q) => q(`select id from public.assets where org_id = $1`, [o.org]));
    expect(seen.map((r) => r.id)).toEqual([o.itemA]);
    const facs = await as(fm, (q) => q(`select id from public.facilities where org_id = $1`, [o.org]));
    expect(facs.map((r) => r.id)).toEqual([o.facA]);
    await expect(as(fm, (q) => q(`select public.create_asset($1, 'Sneaky')`, [o.facB]))).rejects.toThrow(/Not authorised/);
  });

  it("a regional manager sees and manages only assigned facilities, and can only hand out facility manager/viewer access there", async () => {
    const o = await paidOrg("reg");
    const rm = await member(o.org, "regional_manager", [o.facA]);
    const fm = await member(o.org, "facility_manager", [o.facA]);
    const admin = await member(o.org, "org_admin");
    expect((await as(rm, (q) => q(`select id from public.assets where org_id = $1`, [o.org]))).map((r) => r.id)).toEqual([o.itemA]);
    // assigned facility: can see the team and add/remove facility managers
    expect(await one(rm, `select public.list_facility_team($1, $2) as r`, [o.org, o.facA])).toEqual([expect.objectContaining({ user_id: fm, role: "facility_manager" })]);
    await as(rm, (q) => q(`select public.set_facility_grant($1, $2, $3, false)`, [o.org, fm, o.facA]));
    await as(rm, (q) => q(`select public.set_facility_grant($1, $2, $3, true)`, [o.org, fm, o.facA]));
    // unassigned facility: nothing
    await expect(as(rm, (q) => q(`select public.list_facility_team($1, $2)`, [o.org, o.facB]))).rejects.toThrow(/Not authorised/);
    await expect(as(rm, (q) => q(`select public.set_facility_grant($1, $2, $3, true)`, [o.org, fm, o.facB]))).rejects.toThrow(/Not authorised/);
    // no role changes, no granting wider roles, no self-grants, no billing
    await expect(as(rm, (q) => q(`select public.set_member_role($1, $2, 'org_admin')`, [o.org, fm]))).rejects.toThrow(/Not authorised/);
    await expect(as(rm, (q) => q(`select public.set_facility_grant($1, $2, $3, true)`, [o.org, rm, o.facA]))).rejects.toThrow(/Not authorised/);
    await expect(as(rm, (q) => q(`select public.set_facility_grant($1, $2, $3, true)`, [o.org, admin, o.facA]))).rejects.toThrow(/every facility/);
    const perms = (await one(rm, `select public.my_permissions($1, $2) as r`, [o.org, o.facA])) as string[];
    expect(perms).toEqual(expect.arrayContaining(["view", "manage_facility_team"]));
    expect(perms).not.toContain("manage_billing");
    expect(perms).not.toContain("manage_members");
    expect((await one(rm, `select public.my_permissions($1, $2) as r`, [o.org, o.facB])) as string[]).toEqual([]);
  });

  it("nobody can escalate: an administrator can't make an owner, a facility manager can't change roles, nobody changes their own", async () => {
    const o = await paidOrg("esc");
    const admin = await member(o.org, "org_admin");
    const fm = await member(o.org, "facility_manager", [o.facA]);
    const viewer = await member(o.org, "viewer", [o.facA]);
    await expect(as(admin, (q) => q(`select public.set_member_role($1, $2, 'owner')`, [o.org, viewer]))).rejects.toThrow(/Not authorised/);
    await expect(as(fm, (q) => q(`select public.set_member_role($1, $2, 'facility_manager')`, [o.org, viewer]))).rejects.toThrow(/Not authorised/);
    await expect(as(admin, (q) => q(`select public.set_member_role($1, $2, 'owner')`, [o.org, admin]))).rejects.toThrow(/own role|Not authorised/);
    // the owner can make a regional manager; promoting to an organisation-wide role clears facility grants
    await as(o.owner, (q) => q(`select public.set_member_role($1, $2, 'regional_manager')`, [o.org, fm]));
    await as(o.owner, (q) => q(`select public.set_member_role($1, $2, 'org_admin')`, [o.org, fm]));
    expect((await db.query(`select 1 from public.facility_grants where user_id = $1`, [fm])).rows).toHaveLength(0);
    // direct table writes stay closed
    await expect(as(admin, (q) => q(`update public.memberships set role = 'owner' where user_id = $1`, [admin]))).rejects.toThrow();
  });

  it("a different organisation's owner sees nothing of this one", async () => {
    const o = await paidOrg("x1");
    const other = await paidOrg("x2");
    expect(await as(other.owner, (q) => q(`select id from public.assets where org_id = $1`, [o.org]))).toEqual([]);
    await expect(as(other.owner, (q) => q(`select public.list_facility_team($1, $2)`, [o.org, o.facA]))).rejects.toThrow(/Not authorised/);
  });
});

describe("Issue 3: payment before access (no free trial)", () => {
  it("an unpaid organisation can reach billing only: no data through row security, no actions through functions", async () => {
    const owner = await newUser("unpaid");
    const r = (await one(owner, `select public.create_organization_with_facility('Unpaid Care', 'Site', 'Australia/Sydney', 12, 'starter', 'monthly') as r`)) as { org_id: string; facility_id: string };
    await addAsset(r.org_id, r.facility_id, "Hidden radio");
    expect(await as(owner, (q) => q(`select id from public.assets`))).toEqual([]);
    expect(await as(owner, (q) => q(`select id from public.facilities`))).toEqual([]);
    await expect(as(owner, (q) => q(`select public.create_asset($1, 'x')`, [r.facility_id]))).rejects.toThrow(/subscription is not active/);
    // the payment step still works
    expect(((await one(owner, `select public.get_activation_status($1) as r`, [r.org_id])) as { state: string }).state).toBe("payment_required");
    await as(owner, (q) => q(`select public.set_pending_plan($1, 'business', 'annual')`, [r.org_id]));
    expect(await one(owner, `select public.my_account_state() as r`)).toMatchObject({ has_org: true, operational: false, can_bill: true, billing_status: "incomplete" });
    // paying opens everything; changing the pending plan afterwards is refused (that's the provider's portal now)
    await activate(r.org_id);
    expect((await as(owner, (q) => q(`select id from public.assets`))).length).toBe(1);
    await expect(as(owner, (q) => q(`select public.set_pending_plan($1, 'starter', 'monthly')`, [r.org_id]))).rejects.toThrow();
  });

  it("the platform owner cannot start a free trial any more; pilots must be approved explicitly", async () => {
    const owner = await newUser("trialreq");
    const r = (await one(owner, `select public.create_organization_with_facility('T Care', 'Site') as r`)) as { org_id: string };
    const op = await platformStaff("owner");
    await expect(as(op, (q) => q(`select public.platform_set_org_billing($1, 'trial', 'starter', 30, 'Customer asked for a trial')`, [r.org_id]), STAFF)).rejects.toThrow(/Free trials are no longer offered/);
  });
});

describe("Issue 7: private platform portal and platform roles", () => {
  it("platform functions need a listed person, a verified authenticator AND a session signed in with its code", async () => {
    const op = await platformStaff("owner");
    const customer = (await paidOrg("pf")).owner;
    expect(await one(op, `select public.is_platform_staff() as r`, [], { aal: "aal1" })).toBe(false);
    expect(await one(op, `select public.is_platform_staff() as r`, [], STAFF)).toBe(true);
    expect(await one(customer, `select public.is_platform_staff() as r`, [], STAFF)).toBe(false);
    await expect(as(customer, (q) => q(`select public.platform_customer_contacts()`), STAFF)).rejects.toThrow(/Not authorised/);
    await expect(as(op, (q) => q(`select public.platform_customer_contacts()`), { aal: "aal1" })).rejects.toThrow(/Not authorised/);
    expect(await one(op, `select public.platform_me() as r`, [], { aal: "aal1" })).toMatchObject({ listed: true, staff: false, role: "owner", has_factor: true });
  });

  it("a service administrator sees customer contacts and handles MFA recovery, and nothing else", async () => {
    const sa = await platformStaff("service_admin");
    expect(Array.isArray(await one(sa, `select public.platform_customer_contacts() as r`, [], STAFF))).toBe(true);
    expect(Array.isArray(await one(sa, `select public.platform_mfa_requests() as r`, [], STAFF))).toBe(true);
    for (const sql of [`select public.platform_overview()`, `select public.platform_list_admins()`, `select public.platform_operator_memberships()`,
      `select public.platform_create_client('X', 'Y', 'Australia/Sydney', 'nobody@example.test')`, `select public.platform_set_admin('a@b.c', 'owner', 'because')`]) {
      await expect(as(sa, (q) => q(sql), STAFF), sql).rejects.toThrow(/Not authorised/);
    }
  });

  it("customer contacts include the name and phone typed at sign-up, exclude platform staff, and every view is logged", async () => {
    const op = await platformStaff("owner");
    const lead = await newUser("lead", { full_name: "Priya Shah", phone: "+61 2 9876 5432" });
    const rows = (await one(op, `select public.platform_customer_contacts() as r`, [], STAFF)) as { user_id: string; full_name: string; phone: string; billing_status: string }[];
    expect(rows.find((r) => r.user_id === lead)).toMatchObject({ full_name: "Priya Shah", phone: "+61 2 9876 5432", billing_status: "no_organisation" });
    expect(rows.some((r) => r.user_id === op)).toBe(false);
    expect((await db.query(`select 1 from public.platform_audit_log where actor_user_id = $1 and action = 'customers_viewed'`, [op])).rows.length).toBeGreaterThan(0);
  });

  it("changing platform staff needs the platform owner and a code entered in the last 10 minutes", async () => {
    const op = await platformStaff("owner");
    const newbie = await newUser("newstaff");
    const email = (await db.query<{ email: string }>(`select email from auth.users where id = $1`, [newbie])).rows[0]!.email;
    await expect(as(op, (q) => q(`select public.platform_set_admin($1, 'service_admin', 'New support hire')`, [email]), STALE)).rejects.toThrow(/authenticator code again/);
    await as(op, (q) => q(`select public.platform_set_admin($1, 'service_admin', 'New support hire')`, [email]), STAFF);
    expect((await db.query(`select role from public.platform_admins where user_id = $1`, [newbie])).rows[0]).toMatchObject({ role: "service_admin" });
    // not effective until they have their own authenticator
    expect(await one(newbie, `select public.is_platform_staff() as r`, [], { aal: "aal2" })).toBe(false);
    // customer accounts can't be made platform staff; you can't change yourself
    const cust = (await paidOrg("pa")).owner;
    const custEmail = (await db.query<{ email: string }>(`select email from auth.users where id = $1`, [cust])).rows[0]!.email;
    await expect(as(op, (q) => q(`select public.platform_set_admin($1, 'owner', 'should fail')`, [custEmail]), STAFF)).rejects.toThrow(/separate account/);
    await as(op, (q) => q(`select public.platform_remove_admin($1, 'Left the company')`, [newbie]), STAFF);
    await expect(as(op, (q) => q(`select public.platform_remove_admin($1, 'Removing myself')`, [op]), STAFF)).rejects.toThrow(/remove yourself/);
  });

  it("platform staff can't create a customer organisation; client set-up makes the client the owner, never the operator", async () => {
    const op = await platformStaff("owner");
    await expect(as(op, (q) => q(`select public.create_organization_with_facility('Mine', 'Site')`), STAFF)).rejects.toThrow();
    const admin = await newUser("clientadmin");
    const email = (await db.query<{ email: string }>(`select email from auth.users where id = $1`, [admin])).rows[0]!.email;
    const r = (await one(op, `select public.platform_create_client('Client Co', 'Main', 'Australia/Sydney', $1) as r`, [email], STAFF)) as { org_id: string };
    const ms = (await db.query<{ user_id: string; role: string }>(`select user_id, role from public.memberships where org_id = $1`, [r.org_id])).rows;
    expect(ms).toEqual([{ user_id: admin, role: "owner" }]);
  });

  it("a refused operator sign-in is logged", async () => {
    const someone = await newUser("prober");
    await as(someone, (q) => q(`select public.platform_note_refused_signin()`));
    expect((await db.query(`select 1 from public.platform_audit_log where actor_user_id = $1 and action = 'platform_signin_refused'`, [someone])).rows).toHaveLength(1);
  });
});

describe("Issues 2 and 5: optional MFA for customers, recovery through a service administrator", () => {
  it("customers without an authenticator work normally and can choose 'Set up later'; platform staff cannot", async () => {
    const o = await paidOrg("opt");
    expect((await as(o.owner, (q) => q(`select id from public.assets`))).length).toBe(2);
    expect(await one(o.owner, `select public.my_account_state() as r`)).toMatchObject({ has_factor: false, mfa_choice_made: false });
    await as(o.owner, (q) => q(`select public.snooze_mfa_prompt(14)`));
    expect(await one(o.owner, `select public.my_account_state() as r`)).toMatchObject({ mfa_choice_made: true });
    const op = await platformStaff("owner");
    await db.query(`delete from auth.mfa_factors where user_id = $1`, [op]);
    await expect(as(op, (q) => q(`select public.snooze_mfa_prompt(14)`))).rejects.toThrow(/required/);
  });

  it("someone who has an authenticator must still use it (aal2) for customer data", async () => {
    const o = await paidOrg("must");
    await withFactor(o.owner);
    await expect(as(o.owner, (q) => q(`select public.create_asset($1, 'x')`, [o.facA]), { aal: "aal1" })).rejects.toThrow();
    await as(o.owner, (q) => q(`select public.create_asset($1, 'x')`, [o.facA]), { aal: "aal2" });
  });

  it("full recovery: request → service administrator verifies and resets → signed out, must enrol again, emailed, audited", async () => {
    const o = await paidOrg("rec");
    await withFactor(o.owner);
    // only someone with an authenticator can ask; one open request at a time
    const noFactor = await newUser("nofactor");
    await expect(as(noFactor, (q) => q(`select public.request_mfa_recovery('Lost my phone', null)`))).rejects.toThrow(/no authenticator/);
    const id = (await one(o.owner, `select public.request_mfa_recovery('I got a new phone', '0412 345 678') as r`)) as string;
    await expect(as(o.owner, (q) => q(`select public.request_mfa_recovery('Asking again', null)`))).rejects.toThrow(/already have a request/);

    const sa = await platformStaff("service_admin");
    const outsider = (await paidOrg("rec2")).owner;
    await expect(as(outsider, (q) => q(`select public.platform_resolve_mfa_request($1, 'reset', 'Called the number on file', 'Verified')`, [id]), STAFF)).rejects.toThrow(/Not authorised/);
    await expect(as(sa, (q) => q(`select public.platform_resolve_mfa_request($1, 'reset', 'Called the number on file', 'Verified')`, [id]), STALE)).rejects.toThrow(/authenticator code again/);
    await expect(as(sa, (q) => q(`select public.platform_resolve_mfa_request($1, 'reset', 'short', 'Verified')`, [id]), STAFF)).rejects.toThrow(/verified this person/);
    const out = await one(sa, `select public.platform_resolve_mfa_request($1, 'reset', 'Called the number on file, confirmed name and organisation', 'Identity confirmed by phone') as r`, [id], STAFF);
    expect(out).toMatchObject({ outcome: "reset", factors_removed: 1 });

    expect((await db.query(`select 1 from auth.mfa_factors where user_id = $1`, [o.owner])).rows).toHaveLength(0);
    expect(await one(o.owner, `select public.my_account_state() as r`)).toMatchObject({ has_factor: false, reenrol_required: true });
    // until they enrol again, nothing customer-facing works, and "Set up later" is refused
    await expect(as(o.owner, (q) => q(`select public.create_asset($1, 'x')`, [o.facA]))).rejects.toThrow();
    await expect(as(o.owner, (q) => q(`select public.snooze_mfa_prompt(14)`))).rejects.toThrow(/required/);
    expect((await db.query(`select kind, status from public.account_notices where user_id = $1`, [o.owner])).rows).toEqual([{ kind: "mfa_reset", status: "pending" }]);
    expect((await db.query(`select 1 from public.platform_audit_log where actor_user_id = $1 and action = 'mfa_reset'`, [sa])).rows).toHaveLength(1);
    // decided requests are permanent and can't be decided twice
    await expect(as(sa, (q) => q(`select public.platform_resolve_mfa_request($1, 'reject', '', 'Second try')`, [id]), STAFF)).rejects.toThrow(/already been decided/);
    await expect(db.query(`delete from public.mfa_recovery_requests where id = $1`, [id])).rejects.toThrow(/permanent/);
    // enrolling again restores access
    await withFactor(o.owner);
    await as(o.owner, (q) => q(`select public.mfa_enrolment_completed()`), { aal: "aal2" });
    await as(o.owner, (q) => q(`select public.create_asset($1, 'y')`, [o.facA]), { aal: "aal2" });
  });

  it("platform staff authenticators are never reset through this path, and nobody decides their own request", async () => {
    const sa = await platformStaff("service_admin");
    const otherSa = await platformStaff("service_admin");
    const id = (await one(otherSa, `select public.request_mfa_recovery('Lost phone', null) as r`)) as string;
    await expect(as(sa, (q) => q(`select public.platform_resolve_mfa_request($1, 'reset', 'Called the number on file', 'Verified')`, [id]), STAFF)).rejects.toThrow(/platform recovery procedure/);
    const own = (await one(sa, `select public.request_mfa_recovery('My own phone', null) as r`)) as string;
    await expect(as(sa, (q) => q(`select public.platform_resolve_mfa_request($1, 'reject', '', 'Deciding my own')`, [own]), STAFF)).rejects.toThrow(/your own request/);
  });

  it("security tables are closed to the browser roles", async () => {
    const u = await newUser("peek");
    for (const t of ["account_security", "mfa_recovery_requests", "account_notices", "request_throttle", "onboarding_progress"]) {
      await expect(as(u, (q) => q(`select * from public.${t}`)), t).rejects.toThrow();
    }
  });
});

describe("Issue 1: sign-up checks (server only)", () => {
  it("tells the server whether an e-mail is new, unconfirmed or already registered, case-insensitively", async () => {
    const confirmed = await newUser("dupe");
    const pending = await newUser("pending", {}, false);
    const email = async (id: string) => (await db.query<{ email: string }>(`select email from auth.users where id = $1`, [id])).rows[0]!.email;
    const status = async (e: string) => (await service((q) => q(`select public.auth_email_status($1) as r`, [e])))[0]!.r;
    expect(await status((await email(confirmed)).toUpperCase())).toBe("confirmed");
    expect(await status(await email(pending))).toBe("unconfirmed");
    expect(await status("nobody-here@example.test")).toBe("none");
    const u = await newUser("snoop");
    await expect(as(u, (q) => q(`select public.auth_email_status('a@b.c')`))).rejects.toThrow();
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.auth_email_status('a@b.c')`))).rejects.toThrow();
  });

  it("throttles repeated attempts per key, and only the server can count", async () => {
    const hit = async () => (await service((q) => q(`select public.throttle_hit('signup-email:abc', 900, 3) as r`)))[0]!.r;
    expect([await hit(), await hit(), await hit(), await hit()]).toEqual([true, true, true, false]);
    const u = await newUser("t");
    await expect(as(u, (q) => q(`select public.throttle_hit('x', 60, 1)`))).rejects.toThrow();
  });
});

describe("Issue 8: welcome page and getting-started checklist", () => {
  it("tracks seven steps from real data plus manual ticks; viewers can see it but only managers can tick", async () => {
    const o = await paidOrg("ob");
    const viewer = await member(o.org, "viewer", [o.facA]);
    let ob = (await one(o.owner, `select public.get_onboarding($1, $2) as r`, [o.org, o.facA])) as { steps: { key: string; done: boolean }[]; done: number; total: number; welcome_seen: boolean };
    expect(ob.total).toBe(7);
    expect(ob.steps.map((s) => s.key)).toEqual(["facility", "staff", "equipment", "labels", "allocation", "kiosk", "tracking"]);
    expect(ob.steps.find((s) => s.key === "equipment")!.done).toBe(true);   // the org already has items
    expect(ob.welcome_seen).toBe(false);
    await as(viewer, (q) => q(`select public.mark_onboarding($1, $2, 'welcome')`, [o.org, o.facA]));
    await expect(as(viewer, (q) => q(`select public.mark_onboarding($1, $2, 'labels')`, [o.org, o.facA]))).rejects.toThrow(/Not authorised/);
    await as(o.owner, (q) => q(`select public.mark_onboarding($1, $2, 'labels')`, [o.org, o.facA]));
    await expect(as(o.owner, (q) => q(`select public.mark_onboarding($1, $2, 'tracking')`, [o.org, o.facA]))).rejects.toThrow(/Unknown step/);
    ob = (await one(o.owner, `select public.get_onboarding($1, $2) as r`, [o.org, o.facA])) as typeof ob;
    expect(ob.welcome_seen).toBe(true);
    expect(ob.steps.find((s) => s.key === "labels")!.done).toBe(true);
    const other = await paidOrg("ob2");
    await expect(as(other.owner, (q) => q(`select public.get_onboarding($1, $2)`, [o.org, o.facA]))).rejects.toThrow(/Not authorised/);
  });
  it("deleting an organisation (controlled offboarding) still works with checklist progress saved", async () => {
    const owner = await newUser("deleteme");
    const r = (await one(owner, `select public.create_organization_with_facility('Delete Me Care', 'Site') as r`)) as { org_id: string; facility_id: string };
    await activate(r.org_id);
    await as(owner, (q) => q(`select public.mark_onboarding($1, $2, 'welcome')`, [r.org_id, r.facility_id]));
    await db.query(`update public.org_billing set status = 'cancelled' where org_id = $1`, [r.org_id]);
    await service((q) => q(`select public.delete_organisation($1, 'Delete Me Care')`, [r.org_id]));
    expect((await db.query(`select 1 from public.onboarding_progress where org_id = $1`, [r.org_id])).rows).toHaveLength(0);
    expect((await db.query(`select 1 from public.organizations where id = $1`, [r.org_id])).rows).toHaveLength(0);
  });
});
