/**
 * Plan upgrades and downgrades (migration 20261231001500): paused labels, immediate enforcement, reactivation without new labels,
 * the change history, one owner e-mail per change, and the provider's confirmation not counting twice.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";
import { hashSignIn } from "@/lib/pin";
import { PEPPER } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const as = <T,>(user: string, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const one = async (user: string, sql: string, p: unknown[] = []) => (await as(user, (q) => q(sql, p)))[0]!.r;
const service = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));

let n = 0;
const newUser = async (tag: string) => {
  const id = `e1e1e1e1-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, '{}', now())`, [id, `${tag}${n}@example.test`]);
  return id;
};
let evt = 0;
const providerEvent = (org: string, plan: string, interval = "monthly", status = "active") =>
  db.query(`select public.apply_billing_event($1, 'customer.subscription.updated', $2::uuid, $3, $4, $5, 'cus_' || $2::text, 'sub_' || $2::text, now() + interval '30 days', now() + make_interval(secs => $6))`,
    [`evt_${++evt}`, org, plan, status, interval, evt]);
const addAsset = (org: string, fac: string, name: string) =>
  db.query<{ id: string; qr_token: string }>(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token()) returning id, qr_token`, [org, fac, name]);
const paused = async (fac: string) =>
  (await db.query<{ id: string }>(`select id from public.assets where facility_id = $1 and plan_disabled_at is not null order by name`, [fac])).rows.map((r) => r.id);

let owner = "";
let org = "";
let fac = "";
const assets: { id: string; qr: string }[] = [];
let staffRef = "";
const PIN = "246810";
const OWNER_A = "ownerplatform";

beforeAll(async () => {
  db = await createDb();
  owner = await newUser("owner");
  const r = (await one(owner, `select public.create_organization_with_facility('Rose Care', 'Rose House', 'Australia/Sydney', 12, 'business', 'monthly') as r`)) as { org_id: string; facility_id: string };
  org = r.org_id; fac = r.facility_id;
  await providerEvent(org, "business");                       // a paying Plus customer
  for (let i = 1; i <= 12; i++) {
    const a = (await addAsset(org, fac, `Phone ${String(i).padStart(2, "0")}`)).rows[0]!;
    assets.push({ id: a.id, qr: a.qr_token });
  }
  // a staff member who can collect
  staffRef = "rn100";
  const sid = (await one(owner, `select public.create_staff($1, 'Robin Nurse', $2, $3) as r`, [fac, staffRef, "a".repeat(64)])) as string;
  await db.query(`update public.people set pin_hash = $1, credential_state = 'active' where id = (select person_id from public.staff where id = $2)`, [hashSignIn(PEPPER, org, staffRef, PIN), sid]);
  // two AssetTap owners and one service administrator (who gets no e-mail)
  for (const role of ["owner", "owner", "service_admin"]) {
    const u = await newUser(role === "owner" ? OWNER_A : "svc");
    await db.query(`insert into public.platform_admins (user_id, role) values ($1, $2)`, [u, role]);
  }
});
afterAll(async () => { await db.close(); });

const staffAct = (action: string, qr: string) => service(async (q) => (await q(
  `select public.perform_asset_action($1, $2, $3, $4, 'src:test', $5) as r`,
  [action, staffRef, hashSignIn(PEPPER, org, staffRef, PIN), `k-${Math.random().toString(36).slice(2)}`, qr]))[0]!.r as Row);

describe("preview before changing plan", () => {
  it("shows prices from the plan table, the revenue change, features lost and the items that would be paused", async () => {
    await staffAct("collect", assets[11]!.qr);                  // Phone 12 is out
    const p = (await one(owner, `select public.plan_change_preview($1, 'starter', 'monthly') as r`, [org])) as Row & { facilities: Row[] };
    expect(p).toMatchObject({ direction: "downgrade", quantity: 1, current: { plan: "business", price_cents: 3990 }, new: { plan: "starter", price_cents: 990, max_assets: 10 } });
    expect(p.monthly_change_cents).toBe(990 - 3990);
    expect(p.facilities[0]).toMatchObject({ limit: 10, active: 12, paused: 0 });
    expect(((p.facilities[0] as { assets: Row[] }).assets[0])).toMatchObject({ id: assets[11]!.id, out: true });   // out items listed first
  });

  it("is only for the organisation's billing managers", async () => {
    const stranger = await newUser("stranger");
    await expect(one(stranger, `select public.plan_change_preview($1, 'starter', 'monthly') as r`, [org])).rejects.toThrow();
  });
});

describe("downgrade", () => {
  it("needs a reason, and a keep-list no larger than the new allowance", async () => {
    await expect(one(owner, `select public.plan_change_request($1, 'starter', 'monthly', '{}', '') as r`, [org])).rejects.toThrow(/why you are moving/);
    const eleven = assets.slice(0, 11).map((a) => a.id);
    await expect(one(owner, `select public.plan_change_request($1, 'starter', 'monthly', $2, 'Budget') as r`, [org, eleven])).rejects.toThrow(/allows 10/);
  });

  it("pauses the items the manager did not keep, at once; records the change; queues one e-mail per AssetTap owner", async () => {
    const keep = [assets[0]!.id, ...assets.slice(2, 11).map((a) => a.id)];   // all but Phone 02 and Phone 12 (which is out)
    const req = (await one(owner, `select public.plan_change_request($1, 'starter', 'monthly', $2, 'Budget cut this quarter') as r`, [org, keep])) as string;
    // The provider's confirmation arrives FIRST (a race), then the app applies its own step: still one change, with the manager's choice.
    await providerEvent(org, "starter");
    const applied = (await service((q) => q(`select public.plan_change_apply($1) as r`, [req])))[0]!.r as Row;
    expect(applied).toMatchObject({ ok: true });
    const ids = await paused(fac);
    expect(ids).toHaveLength(2);
    expect(ids).toContain(assets[1]!.id);
    expect(ids).toContain(assets[11]!.id);
    const changes = (await db.query(`select * from public.plan_changes where org_id = $1`, [org])).rows as Row[];
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ old_plan: "business", new_plan: "starter", direction: "downgrade", source: "in_app", reason: "Budget cut this quarter",
                                        old_price_cents: 3990, new_price_cents: 990, quantity: 1, monthly_revenue_change_cents: -3000 });
    const fac0 = (changes[0]!.affected as { facilities: Row[] }).facilities[0] as { paused: Row[]; paused_but_out: Row[] };
    expect(fac0.paused).toHaveLength(2);
    expect(fac0.paused_but_out.map((x) => x.id)).toEqual([assets[11]!.id]);
    const notices = (await db.query(`select email from public.owner_notices where org_id = $1 order by email`, [org])).rows as { email: string }[];
    expect(notices).toHaveLength(2);
    expect(notices.every((x) => x.email.startsWith(OWNER_A))).toBe(true);
  });

  it("applying again, or the provider repeating itself, changes nothing and sends nothing more", async () => {
    await providerEvent(org, "starter");
    expect((await db.query(`select count(*)::int n from public.plan_changes where org_id = $1`, [org])).rows[0]).toEqual({ n: 1 });
    expect((await db.query(`select count(*)::int n from public.owner_notices where org_id = $1`, [org])).rows[0]).toEqual({ n: 2 });
  });

  it("a paused label refuses collection with a plain message, but its holder can still return it", async () => {
    const look = await staffAct("lookup", assets[1]!.qr);
    expect(look).toMatchObject({ ok: false, code: "plan_paused" });
    expect(String(look.message)).toMatch(/paused because your facility's plan/);
    const col = await staffAct("collect", assets[1]!.qr);
    expect(col).toMatchObject({ ok: false, code: "plan_paused" });
    const ret = await staffAct("return", assets[11]!.qr);       // Phone 12: paused while out
    expect(ret).toMatchObject({ ok: true });
    expect(await staffAct("collect", assets[11]!.qr)).toMatchObject({ ok: false, code: "plan_paused" });
  });

  it("the shared tablet does not list paused items", async () => {
    const enrol = "e".repeat(63) + "1", device = "d".repeat(63) + "1";
    const kiosk = (await one(owner, `select public.create_kiosk($1, 'Ward tablet', $2) as r`, [fac, enrol])) as string;
    await service((q) => q(`select public.enrol_kiosk($1, $2)`, [enrol, device]));
    const look = (await service((q) => q(`select public.perform_asset_action('lookup', $1, $2, null, 'src:t', null, $3::uuid) as r`,
      [staffRef, hashSignIn(PEPPER, org, staffRef, PIN), kiosk])))[0]!.r as { ok: boolean; available: { id: string }[] };
    expect(look.ok).toBe(true);
    const listed = look.available.map((a) => a.id);
    expect(listed).not.toContain(assets[1]!.id);
    expect(listed).toContain(assets[0]!.id);
  });

  it("the allowance is enforced: a new item is refused while 10 are active", async () => {
    await expect(one(owner, `select public.create_asset($1, 'Phone 13', 'Phone') as r`, [fac])).rejects.toThrow(/allows up to 10/);
  });

  it("managers can swap which items stay active, within the allowance; it is audited", async () => {
    const keep = assets.slice(1, 11).map((a) => a.id);         // swap Phone 01 out, Phone 02 back in
    await one(owner, `select public.assets_plan_selection($1, $2) as r`, [fac, keep]);
    const ids = await paused(fac);
    expect(ids).toContain(assets[0]!.id);
    expect(ids).not.toContain(assets[1]!.id);
    await expect(one(owner, `select public.assets_plan_selection($1, $2) as r`, [fac, assets.map((a) => a.id)])).rejects.toThrow(/allows 10/);
    expect((await db.query(`select count(*)::int n from public.audit_log where org_id = $1 and action = 'assets_plan_selection'`, [org])).rows[0]).toEqual({ n: 1 });
  });

  it("paused items cannot be reactivated around the limit", async () => {
    await expect(db.query(`update public.assets set plan_disabled_at = null where id = $1`, [assets[0]!.id])).rejects.toThrow(/allows up to 10/);
  });
});

describe("upgrade", () => {
  it("reactivates paused items with the same labels, and records an upgrade", async () => {
    const req = (await one(owner, `select public.plan_change_request($1, 'professional', 'monthly', '{}', null) as r`, [org])) as string;
    await service((q) => q(`select public.plan_change_apply($1) as r`, [req]));
    expect(await paused(fac)).toEqual([]);
    const qrNow = (await db.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [assets[0]!.id])).rows[0]!.qr_token;
    expect(qrNow).toBe(assets[0]!.qr);
    expect(await staffAct("lookup", assets[0]!.qr)).toMatchObject({ ok: true, state: "available" });
    const last = (await db.query(`select direction, source, monthly_revenue_change_cents from public.plan_changes where org_id = $1 order by created_at desc limit 1`, [org])).rows[0];
    expect(last).toEqual({ direction: "upgrade", source: "in_app", monthly_revenue_change_cents: 1990 - 990 });
  });

  it("a change made in the payment provider's own portal is enforced and recorded as a provider change", async () => {
    await providerEvent(org, "starter");
    expect(await paused(fac)).toHaveLength(2);
    const last = (await db.query(`select source, reason from public.plan_changes where org_id = $1 order by created_at desc limit 1`, [org])).rows[0];
    expect(last).toEqual({ source: "provider", reason: null });
  });
});

describe("records and visibility", () => {
  it("the change history cannot be edited or deleted", async () => {
    await expect(db.query(`update public.plan_changes set reason = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.plan_changes`)).rejects.toThrow(/append-only/);
  });

  it("the customer sees their own history; only AssetTap owners (with a verified second factor) see everyone's", async () => {
    const mine = (await one(owner, `select public.org_plan_changes($1) as r`, [org])) as Row[];
    expect(mine.length).toBe(3);
    await expect(one(owner, `select public.platform_plan_changes(10) as r`)).rejects.toThrow(/Not authorised/);
  });

  it("each owner e-mail is claimed once, with everything the e-mail needs", async () => {
    const first = (await service((q) => q(`select public.claim_owner_notices(50) as r`)))[0]!.r as Row[];
    expect(first.length).toBe(6);                               // 3 changes x 2 owners
    expect(first[0]).toMatchObject({ org_name: "Rose Care" });
    const again = (await service((q) => q(`select public.claim_owner_notices(50) as r`)))[0]!.r as Row[];
    expect(again).toHaveLength(0);
    for (const x of first) await service((q) => q(`select public.finish_owner_notice($1, true, null)`, [x.id]));
    expect((await db.query(`select count(*)::int n from public.owner_notices where status = 'sent'`)).rows[0]).toEqual({ n: 6 });
  });

  it("organisations without an active subscription cannot request an in-app change", async () => {
    const u = await newUser("pilot");
    const r = (await one(u, `select public.create_organization_with_facility('Pilot Care', 'Pilot House', 'Australia/Sydney', 12, 'starter', 'monthly') as r`)) as { org_id: string };
    await expect(one(u, `select public.plan_change_request($1, 'business', 'monthly', '{}', null) as r`, [r.org_id])).rejects.toThrow(/active subscription/);
  });
});
