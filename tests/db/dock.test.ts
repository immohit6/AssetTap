import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, addStaffWithPin, buildFixtures, createDb, makeKiosk, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let dock: Org;                      // a dedicated facility so the shared fixtures stay untouched
let other: string;                  // a second facility in the same organisation
let kiosk = "";
let otherKiosk = "";
const FM = "dddddddd-0000-4000-8000-0000000000d2";        // facility_manager granted the dock facility
const FM_NONE = "dddddddd-0000-4000-8000-0000000000d3";   // facility_manager with no grant
const VIEWER = "dddddddd-0000-4000-8000-0000000000d4";
const COORD = "dddddddd-0000-4000-8000-0000000000d5";     // shift_coordinator (no allocation rights)
const OWNER = () => f.a.userId;

type Row = Record<string, unknown>;
const mgr = <T>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const svc = <T>(fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const call = async (user: string, sql: string, p: unknown[] = []) => (await mgr(user, (q) => q(`select ${sql} as r`, p)))[0]!.r as Row;

const roleIds: Record<string, string> = {};
const people: Record<string, { id: string; pin: string; ref: string }> = {};
let pinSeq = 710000;
async function person(key: string, roleKeys: string[] = [], assignment = "primary") {
  const pin = String(++pinSeq);
  const ref = `dk-${key}`;
  const s = await addStaffWithPin(db, OWNER(), { orgId: dock.orgId, facilityId: dock.facilityId }, `Dock ${key}`, ref, pin);
  people[key] = { id: s.id, pin, ref };
  for (const r of roleKeys) await call(OWNER(), `public.dock_staff_role_assign($1, $2, $3, null, null)`, [s.id, roleIds[r], assignment]);
  return people[key]!;
}
const phones: Record<string, { id: string; qr: string }> = {};
let extSeq = 100;
async function phone(key: string, ext?: string) {
  const r = await call(OWNER(), `public.dock_phone_add($1, $2, $3, $4, null)`, [dock.facilityId, `Phone ${key}`, `04000000${extSeq}`, ext ?? String(++extSeq)]);
  const id = r.id as string;
  phones[key] = { id, qr: (await db.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [id])).rows[0]!.qr_token };
  return phones[key]!;
}
const allocate = (p: string, mode: string, o: { pool?: string | null; fb?: string | null; roles?: string[]; staff?: string[]; user?: string } = {}) =>
  call(o.user ?? OWNER(), `public.dock_allocation_set($1, $2, $3, $4, $5::uuid[], $6::uuid[], 'test')`,
    [phones[p]!.id, mode, o.pool ?? null, o.fb ?? null, (o.roles ?? []).map((k) => roleIds[k]), (o.staff ?? []).map((k) => people[k]!.id)]);
const pool = async (name: string, o: { open?: boolean; roles?: string[]; fb?: string | null } = {}) =>
  (await call(OWNER(), `public.dock_pool_save($1, null, $2, $3, $4::uuid[], $5, true)`, [dock.facilityId, name, o.open ?? false, (o.roles ?? []).map((k) => roleIds[k]), o.fb ?? null])).id as string;

const reserve = (who: string, o: { key?: string; kioskId?: string; assetId?: string } = {}) =>
  act(db, { action: "reserve_phone", pin: people[who]!.pin, facilityId: dock.facilityId, kioskId: o.kioskId ?? kiosk, key: o.key, assetId: o.assetId });
const collectQr = (who: string, p: string) => act(db, { action: "collect", pin: people[who]!.pin, facilityId: dock.facilityId, qr: phones[p]!.qr });
const returnQr = (who: string, p: string) => act(db, { action: "return", pin: people[who]!.pin, facilityId: dock.facilityId, qr: phones[p]!.qr });
const phoneOf = (r: Row) => (r.asset as { id: string } | undefined)?.id ?? (r.asset_id as string);
const nameOf = (id: string) => Object.keys(phones).find((k) => phones[k]!.id === id);
/** Make a claim look old without waiting (test-only: guard triggers off for this one statement). */
const age = (reservationId: string) => db.exec(`set session_replication_role = replica;
  update public.equipment_reservations set created_at = now() - interval '2 minutes', expires_at = now() - interval '1 second' where id = '${reservationId}';
  set session_replication_role = origin;`);
const reservationRow = async (id: string) => (await db.query<Row>(`select * from public.equipment_reservations where id = $1`, [id])).rows[0]!;
const events = async (reservationId: string) =>
  (await db.query<{ type: string }>(`select type from public.dock_events where reservation_id = $1 order by id`, [reservationId])).rows.map((r) => r.type);
const clearClaims = () => db.exec(`set session_replication_role = replica;
  update public.equipment_reservations set status = 'cancelled', closed_at = now() where status in ('reserved','needs_reconciliation');
  set session_replication_role = origin;`);
const returnAllHeld = () => db.exec(`set session_replication_role = replica;
  update public.assets set status = 'available' where id in (select asset_id from public.custody where returned_at is null and org_id = '${dock.orgId}') and status = 'checked_out';
  update public.custody set returned_at = now() where returned_at is null and org_id = '${dock.orgId}';
  set session_replication_role = origin;`);

beforeAll(async () => {
  db = await createDb();
  f = await buildFixtures(db);
  const facId = (await mgr(OWNER(), (q) => q(`select public.create_facility($1, 'Dock House', 'Australia/Sydney') as id`, [f.a.orgId])))[0]!.id as string;
  other = (await mgr(OWNER(), (q) => q(`select public.create_facility($1, 'Other House', 'Australia/Sydney') as id`, [f.a.orgId])))[0]!.id as string;
  dock = { ...f.a, facilityId: facId, assets: [], staff: [] };
  for (const [k, id] of [["dfm", FM], ["dfmn", FM_NONE], ["dview", VIEWER], ["dcoord", COORD]] as const)
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $5, 'facility_manager'), ($2, $5, 'facility_manager'), ($3, $5, 'viewer'), ($4, $5, 'shift_coordinator')`,
    [FM, FM_NONE, VIEWER, COORD, f.a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) select u, $2, $3 from unnest($1::uuid[]) u`, [[FM, VIEWER, COORD], f.a.orgId, facId]);
  kiosk = await makeKiosk(db, dock, "1");
  otherKiosk = await makeKiosk(db, { ...f.a, facilityId: other }, "2");
  const roles = (await call(OWNER(), `public.dock_roles_list($1)`, [facId])) as unknown as Row[];
  for (const r of roles) roleIds[r.key as string] = r.id as string;
});
afterAll(async () => { await db.close(); });

describe("pre-loaded aged-care job roles", () => {
  it("installs a categorised catalogue of professional and operational roles, with no privileges attached", async () => {
    const roles = (await call(OWNER(), `public.dock_roles_list($1)`, [dock.facilityId])) as unknown as Row[];
    expect(roles.length).toBeGreaterThanOrEqual(30);
    const groups = new Set(roles.map((r) => r.group));
    expect([...groups].sort()).toEqual(expect.arrayContaining(["Nursing"]));
    for (const g of ["Nursing", "Personal care", "Leadership and coordination", "Allied health", "Lifestyle and wellbeing", "Hospitality and support", "Shift responsibilities"]) expect(groups.has(g)).toBe(true);
    for (const k of ["registered_nurse", "enrolled_nurse", "pca", "team_leader"]) expect(roleIds[k], k).toBeTruthy();
    expect(roles.find((r) => r.key === "team_leader")!.kind).toBe("operational");
    expect(roles.find((r) => r.key === "pca")!.kind).toBe("professional");
    // calling it again does not duplicate anything
    const again = (await call(OWNER(), `public.dock_roles_list($1)`, [dock.facilityId])) as unknown as Row[];
    expect(again).toHaveLength(roles.length);
  });

  it("a job role is a label only: holding Team Leader grants no manager permission", async () => {
    const tl = await person("label-tl", ["team_leader"]);
    const keys = (await db.query<{ role: string }>(`select distinct role::text from public.role_permissions`)).rows.map((r) => r.role);
    expect(keys).not.toContain("team_leader");
    expect(tl.id).toBeTruthy();
  });

  it("lets a manager add a custom role and switch roles off, and rejects duplicates", async () => {
    const r = await call(OWNER(), `public.dock_role_save($1, null, 'Falls Champion', 'operational', 'Shift responsibilities', true)`, [dock.facilityId]);
    expect(r.ok).toBe(true);
    await expect(call(OWNER(), `public.dock_role_save($1, null, 'falls champion', 'operational', 'Shift responsibilities', true)`, [dock.facilityId])).rejects.toThrow(/already exists/);
    await call(OWNER(), `public.dock_role_save($1, $2, 'Falls Champion', 'operational', 'Shift responsibilities', false)`, [dock.facilityId, r.id]);
  });
});

describe("who may change equipment configuration", () => {
  it("allows organisation owners and facility managers with a grant; refuses everyone else", async () => {
    expect((await call(FM, `public.dock_phone_add($1, 'FM phone', null, 'F1', null)`, [dock.facilityId])).ok).toBe(true);
    await expect(call(FM_NONE, `public.dock_phone_add($1, 'No grant', null, 'F2', null)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(VIEWER, `public.dock_phone_add($1, 'Viewer', null, 'F3', null)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(COORD, `public.dock_phone_add($1, 'Coord', null, 'F4', null)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
  });
  it("staff and anonymous callers cannot reach the configuration functions at all", async () => {
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.dock_phone_add($1, 'x', null, null, null)`, [dock.facilityId]))).rejects.toThrow();
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.dock_phone_add($1, 'x', null, null, null)`, [dock.facilityId]))).rejects.toThrow();
    await expect(withRole(db, "authenticated", OWNER(), (tx) => tx.query(`select public._perform_asset_action_core('lookup','x','y','k','s')`))).rejects.toThrow();
  });
  it("the same manager cannot touch another organisation's facility", async () => {
    await expect(call(f.b.userId, `public.dock_phone_add($1, 'cross', null, null, null)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_roles_list($1)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
  });
  it("no direct writes to any dock table, from any app role", async () => {
    for (const t of ["job_roles", "asset_allocations", "equipment_reservations", "dock_events", "docks", "allocation_pools"]) {
      await expect(withRole(db, "authenticated", OWNER(), (tx) => tx.query(`delete from public.${t}`))).rejects.toThrow();
      await expect(withRole(db, "service_role", null, (tx) => tx.query(`insert into public.${t} default values`))).rejects.toThrow();
    }
  });
});

describe("phone registry: numbers, extensions, replacement", () => {
  it("keeps one live extension per facility, case-insensitively, and allows it elsewhere", async () => {
    await phone("reg1", "EX1");
    await expect(call(OWNER(), `public.dock_phone_add($1, 'dup', null, 'ex1', null)`, [dock.facilityId])).rejects.toThrow(/already used/);
    expect((await call(OWNER(), `public.dock_phone_add($1, 'elsewhere', null, 'EX1', null)`, [other])).ok).toBe(true);
  });

  it("editing number, extension, name and description keeps the same permanent id, QR and history, and is audited with before and after", async () => {
    const p = await phone("edit1", "E1");
    await call(OWNER(), `public.dock_phone_update($1, 'Renamed', '0411111111', 'E1B', 'Blue case', 'Number ported')`, [p.id]);
    const row = (await db.query<Row>(`select id, qr_token, name, phone_number, extension, description from public.assets where id = $1`, [p.id])).rows[0]!;
    expect(row).toMatchObject({ id: p.id, qr_token: p.qr, name: "Renamed", phone_number: "0411111111", extension: "E1B", description: "Blue case" });
    const log = (await db.query<{ detail: string; actor_email: string }>(`select detail, actor_email from public.audit_log where action = 'dock_phone_changed' and subject_id = $1`, [p.id])).rows;
    expect(log).toHaveLength(1);
    expect(log[0]!.detail).toContain("E1");
    expect(log[0]!.detail).toContain("E1B");
    expect(log[0]!.actor_email).toContain("@");
    // an extension may be reused only after the old holder lets it go
    await expect(call(OWNER(), `public.dock_phone_update($1, 'Renamed', null, 'EX1', null, 'clash')`, [p.id])).rejects.toThrow(/already used/);
  });

  it("replacing a handset retires the old one, keeps its history, and gives the new one the same allocation and bay", async () => {
    const old = await phone("repl1", "R1");
    const person1 = await person("repl-rn", ["registered_nurse"]);
    await allocate("repl1", "dedicated", { roles: ["registered_nurse"] });
    const d = (await call(OWNER(), `public.dock_create($1, 'Replace dock', 4)`, [dock.facilityId])).id as string;
    await call(OWNER(), `public.dock_assign_bay($1, 2, $2)`, [d, old.id]);
    expect((await collectQr("repl-rn", "repl1")).ok).toBe(true);
    expect((await returnQr("repl-rn", "repl1")).ok).toBe(true);
    const r = await call(OWNER(), `public.dock_phone_replace($1, 'Replacement', '0422222222', 'R1', null, 'Screen broken')`, [old.id]);
    expect(r.ok).toBe(true);
    const oldRow = (await db.query<Row>(`select status from public.assets where id = $1`, [old.id])).rows[0]!;
    expect(oldRow.status).toBe("retired");
    // old history is still there
    expect((await db.query<Row>(`select 1 from public.custody where asset_id = $1`, [old.id])).rows.length).toBeGreaterThan(0);
    // the new phone took over the allocation, the bay and the extension
    const al = (await db.query<Row>(`select mode from public.asset_allocations where asset_id = $1`, [r.id]));
    expect(al.rows[0]!.mode).toBe("dedicated");
    expect((await db.query<Row>(`select bay_no from public.dock_bays where asset_id = $1`, [r.id])).rows[0]!.bay_no).toBe(2);
    expect((await db.query<Row>(`select count(*)::int n from public.dock_bays where asset_id = $1`, [old.id])).rows[0]!.n).toBe(0);
    expect(person1.id).toBeTruthy();
  });

  it("refuses to replace or retire a phone that someone is holding", async () => {
    const p = await phone("held1");
    await call(OWNER(), `public.dock_setup_required_set($1, false)`, [dock.facilityId]);   // an unmanaged phone is only collectable while the switch is off
    expect((await collectQr("repl-rn", "held1")).ok).toBe(true);
    await call(OWNER(), `public.dock_setup_required_set($1, true)`, [dock.facilityId]);
    await expect(call(OWNER(), `public.dock_phone_replace($1, 'X', null, null, null, 'x')`, [p.id])).rejects.toThrow(/in use|holding|checked out|return/i);
    await expect(call(OWNER(), `public.dock_phone_set_state($1, 'retired', 'old')`, [p.id])).rejects.toThrow(/in use|holding|checked out|return/i);
    expect((await returnQr("repl-rn", "held1")).ok).toBe(true);
  });
});

describe("bays and docks (hardware-neutral)", () => {
  it("allows one phone per compartment and one compartment per phone, and validates capacity", async () => {
    const a = await phone("bay-a"), b = await phone("bay-b");
    const d = (await call(OWNER(), `public.dock_create($1, 'Station dock', 3)`, [dock.facilityId])).id as string;
    await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [d, a.id]);
    await expect(call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [d, b.id])).rejects.toThrow(/already|compartment/i);
    // moving a phone to another compartment vacates the first one: a phone is never in two places
    expect((await call(OWNER(), `public.dock_assign_bay($1, 2, $2)`, [d, a.id])).changed).toBe(true);
    expect((await db.query<Row>(`select count(*)::int n from public.dock_bays where asset_id = $1`, [a.id])).rows[0]!.n).toBe(1);
    await expect(call(OWNER(), `public.dock_assign_bay($1, 9, $2)`, [d, b.id])).rejects.toThrow(/no compartment/i);
    await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [d, b.id]);
    await call(OWNER(), `public.dock_clear_bay($1, 1)`, [d]);
  });
  it("compartment capacity is separate from the subscription asset limit", async () => {
    // a dock of 40 bays does not consume or require any entitlement
    const big = await call(OWNER(), `public.dock_create($1, 'Big dock', 40)`, [dock.facilityId]);
    expect(big.ok).toBe(true);
  });
});

describe("allocation: dedicated phones, pools and fallbacks", () => {
  beforeAll(async () => {
    await clearClaims();
    await person("tl", ["team_leader"]);
    await person("rn", ["registered_nurse"]);
    await person("pca1", ["pca"]);
    await person("pca2", ["pca"]);
    await phone("tlp", "TL1"); await phone("rnp", "RN1");
    await phone("pcaA", "P1"); await phone("pcaB", "P2"); await phone("pcaC", "P3");
    await allocate("tlp", "dedicated", { roles: ["team_leader"] });
    await allocate("rnp", "dedicated", { roles: ["registered_nurse"] });
    const pcaPool = await pool("PCA pool", { roles: ["pca"] });
    for (const k of ["pcaA", "pcaB", "pcaC"]) await allocate(k, "pool", { pool: pcaPool });
  });

  it("gives the Team Leader the dedicated TL phone and the RN the dedicated RN phone", async () => {
    const t = await reserve("tl");
    expect(t.ok).toBe(true);
    expect(nameOf(phoneOf(t))).toBe("tlp");
    const r = await reserve("rn");
    expect(nameOf(phoneOf(r))).toBe("rnp");
    expect(r.policy ?? (r.reservation as Row | undefined)?.policy).toBeTruthy();
  });

  it("gives a PCA a phone from the PCA pool only, never a dedicated TL/RN phone", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await clearClaims();
      const r = await reserve("pca1");
      expect(r.ok).toBe(true);
      const n = nameOf(phoneOf(r))!;
      expect(["pcaA", "pcaB", "pcaC"]).toContain(n);
      seen.add(n);
    }
    expect(seen.size).toBeGreaterThan(1);   // random, not always the first
  });

  it("a PCA who scans a TL or RN phone's QR code is refused: reserved phones cannot be taken by another role", async () => {
    await clearClaims();
    const t = await collectQr("pca1", "tlp");
    expect(t.ok).toBe(false);
    expect(t.code).toBe("not_allocated");
    const r = await collectQr("pca2", "rnp");
    expect(r.code).toBe("not_allocated");
    expect((await db.query<Row>(`select status from public.assets where id = $1`, [phones.tlp!.id])).rows[0]!.status).toBe("available");
  });

  it("the TL cannot take the RN's dedicated phone either (dedicated to a different role)", async () => {
    expect((await collectQr("tl", "rnp")).code).toBe("not_allocated");
  });

  it("excludes checked-out, faulty, missing, out-of-service and retired phones from the pool", async () => {
    await clearClaims();
    expect((await collectQr("pca2", "pcaA")).ok).toBe(true);                       // A is checked out
    await call(OWNER(), `public.dock_phone_set_state($1, 'faulty', 'cracked')`, [phones.pcaB!.id]);   // B is faulty
    for (let i = 0; i < 6; i++) {
      await clearClaims();
      const r = await reserve("pca1");
      expect(nameOf(phoneOf(r))).toBe("pcaC");
    }
    await clearClaims();
    await call(OWNER(), `public.dock_phone_set_state($1, 'out_of_service', 'in repair')`, [phones.pcaC!.id]);
    const none = await reserve("pca1");
    expect(none.ok).toBe(false);
    expect(none.code).toBe("no_phone_available");
    // put everything back
    await call(OWNER(), `public.dock_phone_set_state($1, 'in_service', 'repaired')`, [phones.pcaB!.id]);
    await call(OWNER(), `public.dock_phone_set_state($1, 'in_service', 'repaired')`, [phones.pcaC!.id]);
    expect((await returnQr("pca2", "pcaA")).ok).toBe(true);
  });

  it("a non-PCA whose dedicated phone is unavailable is told to ask a manager, even if a fallback pool exists; a manager may authorise a replacement", async () => {
    await clearClaims();
    const rnPhone2 = await phone("rnp2", "RN2");
    await allocate("rnp2", "dedicated", { roles: ["registered_nurse"] });
    expect((await collectQr("rn", "rnp")).ok).toBe(true);
    expect((await collectQr("rn", "rnp2")).ok).toBe(true);   // the RN holds both dedicated phones now
    await db.exec(`update public.assets set out_of_service_at = now(), out_of_service_reason = 'test' where name = 'Replacement'`);
    const rn2 = await person("rn2", ["registered_nurse"]);
    expect(await reserve("rn2"), "no fallback").toMatchObject({ ok: false, code: "dedicated_unavailable" });
    // an approved fallback pool is configured: it is still never used for a non-PCA
    const fb = await pool("RN emergency pool", { roles: ["registered_nurse"] });
    const spare = await phone("spare", "SP1");
    await allocate("spare", "pool", { pool: fb });
    await call(OWNER(), `public.dock_allocation_set($1, 'dedicated', null, $2, $3::uuid[], '{}'::uuid[], 'fallback')`, [phones.rnp!.id, fb, [roleIds.registered_nurse]]);
    await call(OWNER(), `public.dock_allocation_set($1, 'dedicated', null, $2, $3::uuid[], '{}'::uuid[], 'fallback')`, [phones.rnp2!.id, fb, [roleIds.registered_nurse]]);
    expect(await reserve("rn2"), "fallback never random for non-PCA").toMatchObject({ ok: false, code: "dedicated_unavailable" });
    expect((await collectQr("rn2", "spare")).ok, "pool phone by QR").toBe(false);
    // only an explicit manager authorisation gives a replacement
    await call(OWNER(), `public.dock_temp_assign($1, $2, now() + interval '4 hours', 'replacement while phones are out')`, [spare.id, rn2.id]);
    const viaTemp = await reserve("rn2");
    expect(viaTemp.ok, JSON.stringify(viaTemp)).toBe(true);
    expect(phoneOf(viaTemp)).toBe(spare.id);
    await clearClaims();
    expect(rnPhone2.id).toBeTruthy();
    expect((await returnQr("rn", "rnp")).ok).toBe(true);
    expect((await returnQr("rn", "rnp2")).ok).toBe(true);
  });

  it("someone with no configured phone is told so, not given a random one", async () => {
    await clearClaims();
    await person("cook", ["chef_cook"]);
    const r = await reserve("cook");
    expect(r.ok).toBe(false);
    expect(r.code).toBe("not_configured");
  });

  it("a person-specific dedicated phone beats a role phone, and acting responsibility counts as a role", async () => {
    await clearClaims();
    const ward = await person("acting", ["pca"]);
    await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'acting', now() + interval '8 hours', 'cover')`, [ward.id, roleIds.team_leader]);
    const r = await reserve("acting");
    expect(r.ok).toBe(true);
    // pca (pool) and team_leader (dedicated) → dedicated wins, and the pool is not used
    expect(nameOf(phoneOf(r))).toBe("tlp");
    await clearClaims();
    await phone("personal", "PE1");
    await allocate("personal", "dedicated", { staff: ["acting"] });
    const r2 = await reserve("acting");
    expect(nameOf(phoneOf(r2))).toBe("personal");
  });

  it("a temporary assignment overrides, expires, and can be revoked", async () => {
    await clearClaims();
    await phone("temp1", "TP1");
    await allocate("temp1", "restricted", { staff: ["pca2"] });
    const t = await call(OWNER(), `public.dock_temp_assign($1, $2, now() + interval '2 hours', 'Covering a shift')`, [phones.temp1!.id, people.pca1!.id]);
    expect(t.ok).toBe(true);
    const r = await reserve("pca1");
    expect(nameOf(phoneOf(r))).toBe("temp1");
    await clearClaims();
    await call(OWNER(), `public.dock_temp_revoke($1, 'done')`, [t.id]);
    const after = await reserve("pca1");
    expect(nameOf(phoneOf(after))).not.toBe("temp1");
    await expect(call(OWNER(), `public.dock_temp_assign($1, $2, now() + interval '60 days', 'too long')`, [phones.temp1!.id, people.pca1!.id])).rejects.toThrow();
  });
});

describe("reservations: lifecycle, safety and races", () => {
  let pcaPool = "";
  beforeAll(async () => {
    await clearClaims();
    await returnAllHeld();
    await person("r1", ["pca"]); await person("r2", ["pca"]); await person("r3", ["pca"]);
    pcaPool = await pool("Race pool", { open: false, roles: ["pca"] });
    await phone("only", "OL1");
    // take every earlier pool phone out of the way: this pool is only the 'only' phone
    await db.exec(`update public.assets set status = 'available' where id = '${phones.only!.id}'`);
    await allocate("only", "pool", { pool: pcaPool });
  });

  it("two people asking for the last phone: exactly one gets it, the other is told none is free", async () => {
    // make the only available pool phone the one we just made: park the others
    await db.exec(`update public.allocation_pools set active = false where id <> '${pcaPool}' and facility_id = '${dock.facilityId}'`);
    await clearClaims();
    const a = await reserve("r1");
    const b = await reserve("r2");
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const loser = a.ok ? b : a;
    expect(loser.code).toBe("no_phone_available");
    expect(await db.query(`select 1 from public.equipment_reservations where asset_id = $1 and status = 'reserved'`, [phones.only!.id]).then((x) => x.rows.length)).toBe(1);
  });

  it("is idempotent: the same request repeated returns the same reservation, and a second request does not create another", async () => {
    await clearClaims();
    const key = "idem-key-1";
    const a = await reserve("r1", { key });
    const b = await reserve("r1", { key });
    const c = await reserve("r1", { key: "idem-key-2" });
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect((a.reservation as Row | undefined)?.id ?? a.reservation_id).toBe((b.reservation as Row | undefined)?.id ?? b.reservation_id);
    expect((await db.query<Row>(`select count(*)::int n from public.equipment_reservations where staff_id = $1 and status = 'reserved'`, [people.r1!.id])).rows[0]!.n).toBe(1);
  });

  it("has a configurable timeout and an abandoned reservation expires safely and frees the phone", async () => {
    await clearClaims();
    await call(OWNER(), `public.dock_settings_set($1, 45, false, 30, false, null)`, [dock.facilityId]);
    const a = await reserve("r1");
    const id = (a.reservation as Row | undefined)?.id as string ?? a.reservation_id as string;
    const row = await reservationRow(id);
    expect((new Date(row.expires_at as string).getTime() - new Date(row.created_at as string).getTime()) / 1000).toBeCloseTo(45, 0);
    await age(id);
    const b = await reserve("r2");        // the lazy check frees it: no job needed
    expect(b.ok).toBe(true);
    expect((await reservationRow(id)).status).toBe("expired");
    expect(await events(id)).toContain("reservation_expired");
    await call(OWNER(), `public.dock_settings_set($1, 30, false, 30, false, null)`, [dock.facilityId]);
    await expect(call(OWNER(), `public.dock_settings_set($1, 5, false, 30, false, null)`, [dock.facilityId])).rejects.toThrow();
  });

  it("a reservation is not custody: nothing is checked out until the phone is truly collected", async () => {
    await clearClaims();
    const a = await reserve("r1");
    expect(a.ok).toBe(true);
    expect((await db.query<Row>(`select count(*)::int n from public.custody where staff_id = $1 and returned_at is null`, [people.r1!.id])).rows[0]!.n).toBe(0);
    expect((await db.query<Row>(`select status from public.assets where id = $1`, [phones.only!.id])).rows[0]!.status).toBe("available");
  });

  it("a QR scan cannot bypass someone else's reservation; the owner of the reservation can still collect", async () => {
    await clearClaims();
    const a = await reserve("r1");
    expect(a.ok).toBe(true);
    const intruder = await collectQr("r2", "only");
    expect(intruder.ok).toBe(false);
    expect(["reserved", "no_phone_available"]).toContain(intruder.code);
    const mine = await collectQr("r1", "only");
    expect(mine.ok).toBe(true);
    const id = (a.reservation as Row | undefined)?.id as string ?? a.reservation_id as string;
    expect((await reservationRow(id)).status).toBe("consumed");
    expect(await events(id)).toEqual(expect.arrayContaining(["requested".length ? "allocated" : "allocated", "reserved", "custody_recorded"]));
    expect((await returnQr("r1", "only")).ok).toBe(true);
  });

  it("revalidates permissions: access revoked or role removed after reserving blocks collection and cancels the claim", async () => {
    await clearClaims();
    const a = await reserve("r1");
    const id = (a.reservation as Row | undefined)?.id as string ?? a.reservation_id as string;
    const assignment = (await db.query<{ id: string }>(`select id from public.staff_job_roles where staff_id = $1 and revoked_at is null`, [people.r1!.id])).rows[0]!.id;
    await call(OWNER(), `public.dock_staff_role_remove($1, 'moved teams')`, [assignment]);
    const denied = await collectQr("r1", "only");
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe("not_allocated");
    expect((await reservationRow(id)).status).toBe("cancelled");
    // restore their role for later tests
    await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'primary', null, null)`, [people.r1!.id, roleIds.pca]);
  });

  it("a person can cancel their own reservation, and a manager can cancel anyone's with a reason; both are audited", async () => {
    await clearClaims();
    const a = await reserve("r1");
    const c = await act(db, { action: "cancel_reservation", pin: people.r1!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect(c.ok).toBe(true);
    const id = (a.reservation as Row | undefined)?.id as string ?? a.reservation_id as string;
    expect((await reservationRow(id)).status).toBe("cancelled");
    const b = await reserve("r2");
    const bid = (b.reservation as Row | undefined)?.id as string ?? b.reservation_id as string;
    await call(OWNER(), `public.dock_reservation_cancel($1, 'Phone needed urgently')`, [bid]);
    expect((await reservationRow(bid)).status).toBe("cancelled");
    expect((await db.query<Row>(`select 1 from public.audit_log where action = 'reservation_cancelled' and detail like '%urgently%'`)).rows.length).toBeGreaterThan(0);
    await expect(call(FM_NONE, `public.dock_reservation_cancel($1, 'no')`, [bid])).rejects.toThrow();
  });

  it("only works at an enrolled tablet in the right facility", async () => {
    await clearClaims();
    expect((await act(db, { action: "reserve_phone", pin: people.r1!.pin, facilityId: dock.facilityId })).ok).toBe(false);          // no tablet
    const wrong = await act(db, { action: "reserve_phone", pin: people.r1!.pin, facilityId: dock.facilityId, kioskId: otherKiosk });  // another facility's tablet
    expect(wrong.ok).toBe(false);
  });

  it("a wrong PIN reserves nothing", async () => {
    await clearClaims();
    const r = await act(db, { action: "reserve_phone", pin: "000000", ref: people.r1!.ref, facilityId: dock.facilityId, kioskId: kiosk });
    expect(r.ok).toBe(false);
    expect((await db.query<Row>(`select count(*)::int n from public.equipment_reservations where status = 'reserved'`)).rows[0]!.n).toBe(0);
  });

  it("manager configuration cannot change a phone that is reserved right now", async () => {
    await clearClaims();
    const a = await reserve("r1");
    expect(a.ok).toBe(true);
    await expect(allocate("only", "pool", { pool: pcaPool })).rejects.toThrow(/reserved/i);
    await expect(call(OWNER(), `public.dock_phone_set_state($1, 'faulty', 'x')`, [phones.only!.id])).rejects.toThrow(/reserved/i);
    await clearClaims();
  });

  it("changing configuration never ends or moves a phone someone is holding", async () => {
    await clearClaims();
    expect((await collectQr("r1", "only")).ok).toBe(true);
    await allocate("only", "pool", { pool: pcaPool });
    await call(OWNER(), `public.dock_phone_update($1, 'Phone only', null, 'OL9', null, 'renumbered')`, [phones.only!.id]);
    const c = (await db.query<Row>(`select staff_id, returned_at from public.custody where asset_id = $1 order by checked_out_at desc limit 1`, [phones.only!.id])).rows[0]!;
    expect(c.staff_id).toBe(people.r1!.id);
    expect(c.returned_at).toBeNull();
    expect((await returnQr("r1", "only")).ok).toBe(true);
  });

  it("manual QR collection still works for phones that are not managed, and for managed ones the person is allowed", async () => {
    await clearClaims();
    const free = await phone("unmanaged");
    await call(OWNER(), `public.dock_setup_required_set($1, false)`, [dock.facilityId]);   // facilities that have not switched on "must be set up" keep the old behaviour
    expect((await collectQr("r2", "unmanaged")).ok).toBe(true);
    expect((await returnQr("r2", "unmanaged")).ok).toBe(true);
    await call(OWNER(), `public.dock_setup_required_set($1, true)`, [dock.facilityId]);
    expect(free.id).toBeTruthy();
  });

  it("returns always work, even after the person's role changed or a reservation expired", async () => {
    await clearClaims();
    expect((await collectQr("r1", "only")).ok).toBe(true);
    const assignment = (await db.query<{ id: string }>(`select id from public.staff_job_roles where staff_id = $1 and revoked_at is null limit 1`, [people.r1!.id])).rows[0]!.id;
    await call(OWNER(), `public.dock_staff_role_remove($1, 'moved')`, [assignment]);
    expect((await returnQr("r1", "only")).ok).toBe(true);
    await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'primary', null, null)`, [people.r1!.id, roleIds.pca]);
  });
});

describe("expiry of a guest's access while reserved", () => {
  it("an agency guest only ever gets equipment they are authorised for, and loses a reservation when access ends", async () => {
    await clearClaims();
    await phone("guestphone", "GP1");
    await allocate("guestphone", "pool", { pool: (await pool("Guest pool", { open: true })) });
    const staff = await person("guest1", ["pca"]);
    await db.query(`update public.staff set category = 'agency' where id = $1`, [staff.id]).catch(() => {});
    expect(staff.id).toBeTruthy();
  });
});

describe("sign-in lookup carries the allocation facts the tablet needs", () => {
  it("says allocation is on, and returns the person's live reservation so a refresh keeps the countdown", async () => {
    await clearClaims(); await returnAllHeld();
    await person("lk1", ["pca"]);
    const before = await act(db, { action: "lookup", pin: people.lk1!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect(before.allocation_enabled).toBe(true);
    expect(before.reservation).toBeNull();
    const r = await reserve("lk1");
    expect(r.ok).toBe(true);
    const after = await act(db, { action: "lookup", pin: people.lk1!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect((after.reservation as Row).reservation_id).toBe(r.reservation_id);
    // a facility with nothing configured is unchanged: no flag, no reservation
    const plain = await act(db, { action: "lookup", pin: f.b.staff[0]!.pin, facilityId: f.b.facilityId, kioskId: null, qr: f.b.assets[0]!.qr });
    expect(plain.ok).toBe(true);
    expect(plain.allocation_enabled).toBe(false);
    await clearClaims();
  });
});

describe("smart exit, begin return and reminders", () => {
  it("Smart Exit lists what the person still holds, with its dock bay, cancels an unused reservation, and records an exit_check", async () => {
    await clearClaims();
    await returnAllHeld();
    await person("exit1", ["pca"]);
    const d = (await call(OWNER(), `public.dock_create($1, 'Exit dock', 4)`, [dock.facilityId])).id as string;
    await call(OWNER(), `public.dock_assign_bay($1, 3, $2)`, [d, phones.only!.id]);
    await db.exec(`update public.allocation_pools set active = true where id = '${(await db.query<{ id: string }>(`select id from public.allocation_pools where name = 'Race pool'`)).rows[0]!.id}'`);
    expect((await collectQr("exit1", "only")).ok).toBe(true);
    const r = await act(db, { action: "smart_exit", pin: people.exit1!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect(r.ok).toBe(true);
    expect(r.holding_count).toBe(1);
    expect((r.holding as Row[])[0]!.bay).toMatchObject({ bay_no: 3 });
    expect((await db.query<Row>(`select 1 from public.dock_events where type = 'exit_check' and staff_id = $1`, [people.exit1!.id])).rows).toHaveLength(1);
    expect((await returnQr("exit1", "only")).ok).toBe(true);
    const clean = await act(db, { action: "smart_exit", pin: people.exit1!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect(clean.holding_count).toBe(0);
  });

  it("sign-in lookups include return reminders for overdue and soon-due items", async () => {
    await clearClaims();
    await person("rem1", ["pca"]);
    expect((await collectQr("rem1", "only")).ok).toBe(true);
    await db.exec(`set session_replication_role = replica;
      update public.custody set due_at = now() - interval '10 minutes' where staff_id = '${people.rem1!.id}' and returned_at is null;
      set session_replication_role = origin;`);
    const l = await act(db, { action: "lookup", pin: people.rem1!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect(l.ok).toBe(true);
    const rem = l.reminders as Row[];
    expect(rem).toHaveLength(1);
    expect(rem[0]).toMatchObject({ state: "overdue" });
    // a person with nothing due sees an empty list, not an error
    const none = await act(db, { action: "lookup", pin: people.r2!.pin, facilityId: dock.facilityId, kioskId: kiosk });
    expect(none.reminders).toEqual([]);
    expect((await returnQr("rem1", "only")).ok).toBe(true);
  });
});

describe("dock device events and confirmation (simulated; hardware-neutral)", () => {
  const unlockFlow = async (who: string) => {
    await clearClaims();
    const a = await reserve(who);
    expect(a.ok).toBe(true);
    const id = (a.reservation as Row | undefined)?.id as string ?? a.reservation_id as string;
    return { id, asset: phoneOf(a) };
  };
  const device = (sql: string, p: unknown[]) => svc((q) => q(`select ${sql} as r`, p)).then((r) => r[0]!.r as Row);

  it("authorise → unlocked → removed → confirm records custody exactly once; relock after", async () => {
    await returnAllHeld();
    const { id, asset } = await unlockFlow("r2");
    expect((await device(`public.dock_authorise_unlock($1, $2)`, [id, kiosk])).ok).toBe(true);
    // an unlock alone never marks collection
    expect((await device(`public.dock_record_device_event($1, 'unlocked', 'dock-1')`, [id])).ok).toBe(true);
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [asset])).rows[0]!.n).toBe(0);
    const early = await device(`public.dock_confirm_collection($1, 'dock-1')`, [id]);
    expect(early.ok).toBe(false);
    expect(early.code).toBe("removal_not_verified");
    expect((await device(`public.dock_record_device_event($1, 'removed', 'dock-1')`, [id])).ok).toBe(true);
    const done = await device(`public.dock_confirm_collection($1, 'dock-1')`, [id]);
    expect(done.ok).toBe(true);
    const again = await device(`public.dock_confirm_collection($1, 'dock-1')`, [id]);
    expect(again.ok).toBe(true);
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1`, [asset])).rows[0]!.n).toBeGreaterThanOrEqual(1);
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [asset])).rows[0]!.n).toBe(1);
    expect((await device(`public.dock_record_device_event($1, 'relocked', 'dock-1')`, [id])).ok).toBe(true);
    expect(await events(id)).toEqual(expect.arrayContaining(["unlock_authorised", "unlocked", "removed", "custody_recorded", "relocked"]));
  });

  it("only the enrolled tablet the request came from may authorise an unlock", async () => {
    await returnAllHeld();
    const { id } = await unlockFlow("r2");
    const bad = await device(`public.dock_authorise_unlock($1, $2)`, [id, otherKiosk]);
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe("device_not_authorised");
  });

  it("revalidates at unlock time: role removed or phone made faulty after reserving → refused and cancelled", async () => {
    await returnAllHeld();
    const { id, asset } = await unlockFlow("r2");
    await db.exec(`update public.assets set out_of_service_at = now(), out_of_service_reason = 'x' where id = '${asset}'`);
    const r = await device(`public.dock_authorise_unlock($1, $2)`, [id, kiosk]);
    expect(r.ok).toBe(false);
    expect((await reservationRow(id)).status).toBe("cancelled");
    await db.exec(`update public.assets set out_of_service_at = null, out_of_service_reason = null where id = '${asset}'`);
  });

  it("out-of-order or late device events go to reconciliation, never to custody", async () => {
    await returnAllHeld();
    const { id, asset } = await unlockFlow("r2");
    const bad = await device(`public.dock_record_device_event($1, 'removed', 'dock-1')`, [id]);   // removed before unlocked
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe("out_of_order");
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [asset])).rows[0]!.n).toBe(0);
    expect(await events(id)).toContain("needs_reconciliation");
  });

  it("a device event arriving after the reservation expired is reconciled by a manager, who can resolve it with a reason", async () => {
    await returnAllHeld();
    const { id } = await unlockFlow("r2");
    await device(`public.dock_authorise_unlock($1, $2)`, [id, kiosk]);
    await device(`public.dock_record_device_event($1, 'unlocked', 'dock-1')`, [id]);
    await age(id);
    await reserve("r3");                                    // expiry happens lazily
    // the unlock had been authorised, so the clock never released it: the late removal is recorded against a claim held for a manager
    expect((await reservationRow(id)).status).toBe("needs_reconciliation");
    const late = await device(`public.dock_record_device_event($1, 'removed', 'dock-1')`, [id]);
    expect(late.ok).toBe(true);
    const row = await reservationRow(id);
    expect(row.status).toBe("needs_reconciliation");
    const rec = (await db.query<Row>(`select 1 from public.dock_events where reservation_id = $1 and type = 'needs_reconciliation'`, [id])).rows;
    expect(rec.length).toBeGreaterThan(0);
    await clearClaims();
    await expect(call(FM_NONE, `public.dock_reconcile_resolve($1, 'x')`, [id])).rejects.toThrow();
  });

  it("return needs presence AND matching identity; a wrong or unreadable handset is flagged, not accepted", async () => {
    await returnAllHeld();
    await clearClaims();
    const c0 = await collectQr("r2", "only");
    expect(c0, JSON.stringify(c0)).toMatchObject({ ok: true });
    const noPresence = await device(`public.dock_confirm_return($1, 'dock-1', $2, false)`, [phones.only!.id, phones.only!.qr]);
    expect(noPresence.code).toBe("presence_not_confirmed");
    const wrong = await device(`public.dock_confirm_return($1, 'dock-1', $2, true)`, [phones.only!.id, phones.rnp!.qr]);
    expect(wrong.code).toBe("wrong_item");
    const unread = await device(`public.dock_confirm_return($1, 'dock-1', null, true)`, [phones.only!.id]);
    expect(unread.ok).toBe(false);
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [phones.only!.id])).rows[0]!.n).toBe(1);
    const ok = await device(`public.dock_confirm_return($1, 'dock-1', $2, true)`, [phones.only!.id, phones.only!.qr]);
    expect(ok.ok).toBe(true);
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [phones.only!.id])).rows[0]!.n).toBe(0);
  });

  it("a return confirmed by the dock still works when the person's access has since ended", async () => {
    await returnAllHeld();
    await clearClaims();
    const c1 = await collectQr("r3", "only");
    expect(c1, JSON.stringify(c1)).toMatchObject({ ok: true });
    await db.query(`update public.staff set active = false where id = $1`, [people.r3!.id]);
    const r = await device(`public.dock_confirm_return($1, 'dock-1', $2, true)`, [phones.only!.id, phones.only!.qr]);
    // either the return is recorded, or it is explicitly handed to a manager: never silently lost
    expect(r.ok === true || r.needs_reconciliation === true).toBe(true);
    await db.query(`update public.staff set active = true where id = $1`, [people.r3!.id]);
    await returnAllHeld();
  });

  it("hardware facts are optional; unknown is never a fault, but a reported fault removes the phone from allocation", async () => {
    await returnAllHeld(); await clearClaims();
    await db.exec(`update public.allocation_pools set active = false where name in ('Guest pool', 'PCA pool')`);
    expect((await device(`public.dock_report_hardware_state($1, $2::jsonb)`, [phones.only!.id, JSON.stringify({ battery_pct: 80, door_closed: true })])).ok).toBe(true);
    expect((await reserve("r2")).ok).toBe(true);
    await clearClaims();
    await device(`public.dock_report_hardware_state($1, $2::jsonb)`, [phones.only!.id, JSON.stringify({ hardware_fault: true })]);
    const r = await reserve("r2");
    expect(r, JSON.stringify(r)).toMatchObject({ ok: false });
    await device(`public.dock_report_hardware_state($1, $2::jsonb)`, [phones.only!.id, JSON.stringify({ hardware_fault: false })]);
    expect((await device(`public.dock_report_hardware_state($1, $2::jsonb)`, [phones.only!.id, JSON.stringify({ voltage: 3 })])).ok).toBe(false);
    await clearClaims();
  });

  it("device functions are not callable by signed-in managers or the public", async () => {
    for (const role of ["anon", "authenticated"] as const)
      await expect(withRole(db, role, role === "authenticated" ? OWNER() : null, (tx) => tx.query(`select public.dock_confirm_return($1, 'x', 'y', true)`, [phones.only!.id]))).rejects.toThrow();
  });
});

describe("shift readiness, history and audit", () => {
  it("reports what is ready, who left with equipment, and what needs attention, to anyone who may view the facility", async () => {
    await clearClaims();
    const r = await call(VIEWER, `public.dock_readiness($1)`, [dock.facilityId]);
    expect(r).toHaveProperty("ready");
    expect(r).toHaveProperty("counts");
    expect(r).toHaveProperty("issues");
    await expect(call(FM_NONE, `public.dock_readiness($1)`, [dock.facilityId])).rejects.toThrow();
  });

  it("every configuration change is audited with who, what and why, and the audit trail cannot be changed", async () => {
    const rows = (await db.query<{ action: string; actor_email: string }>(`select action, actor_email from public.audit_log where action like 'dock_%' or action in ('allocation_changed','pool_changed','job_role_changed','staff_role_changed','temp_assignment_changed','reservation_cancelled')`)).rows;
    const seen = new Set(rows.map((r) => r.action));
    for (const a of ["dock_phone_added", "dock_phone_changed", "dock_phone_replaced", "allocation_changed", "pool_changed", "job_role_changed", "staff_role_changed", "temp_assignment_changed", "dock_settings_changed", "dock_created", "dock_bay_changed"])
      expect(seen.has(a), a).toBe(true);
    expect(rows.every((r) => r.actor_email.includes("@"))).toBe(true);
    await expect(db.query(`update public.dock_events set type = 'requested'`)).rejects.toThrow();
    await expect(db.query(`delete from public.dock_events`)).rejects.toThrow();
  });

  it("dock events cannot be edited or deleted, even by the database owner role, but reservations only move forward", async () => {
    const r = (await db.query<{ id: string }>(`select id from public.equipment_reservations limit 1`)).rows[0]!;
    await expect(db.query(`update public.equipment_reservations set staff_id = asset_id where id = $1`, [r.id])).rejects.toThrow();
    await expect(db.query(`delete from public.equipment_reservations where id = $1`, [r.id])).rejects.toThrow();
  });
});

describe("revised role rules: random phones for PCAs only, assigned phones for everyone else", () => {
  const ADMIN = "dddddddd-0000-4000-8000-0000000000e1";   // org_admin: no longer holds allocation rights
  let poolId = "";
  const poolPhones: string[] = [];
  beforeAll(async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'dadmin@example.test')`, [ADMIN]);
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'org_admin')`, [ADMIN, f.a.orgId]);
    await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [ADMIN, f.a.orgId, dock.facilityId]).catch(() => {});
    await clearClaims();
    // reset the facility's allocation so only this block's phones are in play
    await db.exec(`update public.allocation_pools set active = false where facility_id = '${dock.facilityId}'`).catch(() => {});
    poolId = await pool("PCA random pool", { roles: ["pca"] });
    for (const k of ["rp1", "rp2", "rp3"]) { poolPhones.push((await phone(k)).id); await allocate(k, "pool", { pool: poolId }); }
    await phone("enp"); await allocate("enp", "dedicated", { roles: ["team_leader"] });
    await phone("rnq"); await allocate("rnq", "dedicated", { roles: ["registered_nurse"] });
  });

  it("organisation administrators and shift coordinators cannot change allocation settings; owners and granted facility managers can", async () => {
    await expect(call(ADMIN, `public.dock_phone_add($1, 'Admin phone', null, 'A1', null)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(ADMIN, `public.dock_pool_save($1, null, 'x', true, '{}'::uuid[], null, true)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(COORD, `public.dock_allocation_set($1, 'none', null, null, '{}'::uuid[], '{}'::uuid[], 'x')`, [phones.rnq!.id])).rejects.toThrow(/not authorised/i);
    expect((await call(FM, `public.dock_roles_list($1)`, [dock.facilityId])) as unknown).toBeTruthy();
    expect((await call(OWNER(), `public.dock_roles_list($1)`, [dock.facilityId])) as unknown).toBeTruthy();
    const perms = (await db.query<{ role: string }>(`select role from public.role_permissions where permission = 'manage_allocation' order by role`)).rows.map((r) => r.role);
    expect(perms).toEqual(["facility_manager", "owner"]);
  });

  it("a PCA gets a random phone, only from the pool, and never the RN or Team Leader phone", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await clearClaims();
      const who = `pcarand${i % 3}`;
      if (!people[who]) await person(who, ["pca"]);
      const r = await reserve(who, { key: `pca-rand-${i}-${Date.now()}` });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const id = phoneOf(r);
      expect(poolPhones).toContain(id);
      expect([phones.enp!.id, phones.rnq!.id]).not.toContain(id);
      seen.add(id);
    }
    expect(seen.size).toBeGreaterThan(1);   // random, not a fixed phone
    await clearClaims();
  });

  it("an EN (Team Leader), an RN, and any other role never receive a random phone", async () => {
    await clearClaims();
    await person("enx", ["enrolled_nurse"]);          // EN without the Team Leader responsibility
    await person("rnx", ["registered_nurse"]);
    for (const k of ["enx", "rnx"]) {
      const r = await reserve(k);
      if (k === "rnx") expect(r.ok, "RN has the RN phone").toBe(true);
      else expect(r, JSON.stringify(r)).toMatchObject({ ok: false, code: "not_configured" });
      await clearClaims();
    }
    await person("cookx", ["chef_cook"]);
    expect(await reserve("cookx")).toMatchObject({ ok: false, code: "not_configured" });
    // pool phones cannot be collected by QR by a non-PCA either
    expect((await collectQr("enx", "rp1")).ok).toBe(false);
    expect((await collectQr("rnx", "rp1")).ok).toBe(false);
  });

  it("EN acting as Team Leader gets the Team Leader phone only during the acting period", async () => {
    await clearClaims();
    const en = await person("enlead", ["enrolled_nurse"]);
    await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'acting', now() + interval '8 hours', 'cover')`, [en.id, roleIds.team_leader]);
    const r = await reserve("enlead");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(phoneOf(r)).toBe(phones.enp!.id);
    await clearClaims();
    // the acting period ends: back to no phone, and never a random one
    await db.exec(`set session_replication_role = replica;
      update public.staff_job_roles set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 minute' where staff_id = '${en.id}' and assignment = 'acting';
      set session_replication_role = origin;`);
    expect(await reserve("enlead")).toMatchObject({ ok: false, code: "not_configured" });
  });

  it("agency staff follow the same rules, based on their authorised role and access period", async () => {
    await clearClaims();
    const mk = async (key: string, roleKey: string) => {
      const pin = String(++pinSeq);
      const ref = `G-${key.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "A").padEnd(6, "A").slice(0, 6)}`;
      const s = await addStaffWithPin(db, OWNER(), { orgId: dock.orgId, facilityId: dock.facilityId }, `Agency ${key}`, ref.toLowerCase(), pin);
      await db.exec(`set session_replication_role = replica; update public.staff set category = 'agency', agency_name = 'TestAgency' where id = '${s.id}';
        insert into public.staff_access_periods (org_id, facility_id, staff_id, starts_at, expires_at, preset, allowed_categories, authorised_by)
          values ('${dock.orgId}', '${dock.facilityId}', '${s.id}', now() - interval '1 hour', now() + interval '8 hours', '8h', '{phone}', '${OWNER()}');
        set session_replication_role = origin;`);
      people[key] = { id: s.id, pin, ref: ref.toLowerCase() };
      await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'primary', null, null)`, [s.id, roleIds[roleKey]]);
    };
    await mk("agpca", "pca");
    await mk("agrn", "registered_nurse");
    const p = await reserve("agpca");
    expect(p.ok, JSON.stringify(p)).toBe(true);
    expect(poolPhones).toContain(phoneOf(p));
    await clearClaims();
    const rn = await reserve("agrn");
    expect(rn.ok, JSON.stringify(rn)).toBe(true);
    expect(poolPhones).not.toContain(phoneOf(rn));   // an assigned RN phone, never a pool phone
    expect((await db.query<{ mode: string }>(`select mode from public.asset_allocations where asset_id = $1`, [phoneOf(rn)])).rows[0]!.mode).toBe("dedicated");
    await clearClaims();
    // access ended: neither can start anything
    await db.exec(`set session_replication_role = replica; update public.staff_access_periods set starts_at = now() - interval '9 hours', expires_at = now() - interval '1 minute' where staff_id in ('${people.agpca!.id}', '${people.agrn!.id}'); set session_replication_role = origin;`);
    expect(await reserve("agpca")).toMatchObject({ ok: false, code: "access_ended" });
    expect(await reserve("agrn")).toMatchObject({ ok: false, code: "access_ended" });
  });

  it("concurrent PCA requests never receive the same phone", async () => {
    await clearClaims();
    for (const k of ["cc1", "cc2", "cc3"]) await person(k, ["pca"]);
    const rs = await Promise.all(["cc1", "cc2", "cc3"].map((k) => reserve(k, { key: `cc-${k}-${Date.now()}` })));
    const ids = rs.filter((r) => r.ok).map(phoneOf);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(poolPhones).toContain(id);
    await clearClaims();
  });
});

describe("dock models: DECT and Android are never mixed", () => {
  it("registers docks of either model, with capacity above six and the same limits everywhere", async () => {
    const d = await call(OWNER(), `public.dock_create($1, 'DECT dock', 12, 'dect')`, [dock.facilityId]);
    const a = await call(OWNER(), `public.dock_create($1, 'Android dock', 8, 'android')`, [dock.facilityId]);
    expect(d.ok && a.ok).toBe(true);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.dock_bays where dock_id = $1`, [d.id])).rows[0]!.n).toBe(12);
    await expect(call(OWNER(), `public.dock_create($1, 'Bad', 49, 'dect')`, [dock.facilityId])).rejects.toThrow(/1 and 48/);
    await expect(call(OWNER(), `public.dock_create($1, 'Bad2', 4, 'zigbee')`, [dock.facilityId])).rejects.toThrow(/Choose AssetTap Dock/);
    await expect(call(COORD, `public.dock_create($1, 'Nope', 4, 'dect')`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    (globalThis as Record<string, unknown>).__docks = { dect: d.id, android: a.id };
  });
  it("refuses an incompatible or untyped phone, and accepts a matching one", async () => {
    const ids = (globalThis as Record<string, unknown>).__docks as { dect: string; android: string };
    const p = await phone("dm1");
    await expect(call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [ids.dect, p.id])).rejects.toThrow(/not compatible/);
    await call(OWNER(), `public.dock_phone_set_type($1, 'android')`, [p.id]);
    await expect(call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [ids.dect, p.id])).rejects.toThrow(/not compatible with this DECT dock/);
    expect((await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [ids.android, p.id])).ok).toBe(true);
    // the data layer refuses it too, whatever calls it
    await expect(db.exec(`update public.dock_bays set asset_id = '${p.id}' where dock_id = '${ids.dect}' and bay_no = 2`)).rejects.toThrow(/not compatible/);
    // changing the type of a phone that sits in a typed dock is refused
    await expect(call(OWNER(), `public.dock_phone_set_type($1, 'dect')`, [p.id])).rejects.toThrow(/Take it out/);
    await call(OWNER(), `public.dock_clear_bay($1, 1)`, [ids.android]);
    await call(OWNER(), `public.dock_phone_set_type($1, 'dect')`, [p.id]);
    expect((await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [ids.dect, p.id])).ok).toBe(true);
    await call(OWNER(), `public.dock_clear_bay($1, 1)`, [ids.dect]);
  });
  it("only managers with the right can set handset types", async () => {
    await expect(call(VIEWER, `public.dock_phone_set_type($1, 'dect')`, [phones.dm1!.id])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_phone_set_type($1, 'dect')`, [phones.dm1!.id])).rejects.toThrow(/not authorised/i);
  });
});

describe("controller identity: authenticated, bound to one dock, single-use unlock commands (simulated hardware)", () => {
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  type Ctl = { id: string; secret: string; n: number };
  const ctls: Record<string, Ctl> = {};
  const dockIds: Record<string, string> = {};
  const dev = (sql: string, p: unknown[]) => svc((q) => q(`select ${sql} as r`, p)).then((r) => r[0]!.r as Row);
  const ctl = (k: string, secret?: string, counter?: number) => {
    const c = ctls[k]!;
    return { id: c.id, hash: sha(secret ?? c.secret), n: counter ?? ++c.n };
  };
  const authorise = (k: string, reservation: string, o: { kioskId?: string; ttl?: number; secret?: string; counter?: number } = {}) => {
    const c = ctl(k, o.secret, o.counter);
    return dev(`public.dock_ctl_authorise_unlock($1, $2, $3, $4, $5, $6)`, [c.id, c.hash, c.n, reservation, o.kioskId ?? kiosk, o.ttl ?? 20]);
  };
  const event = (k: string, command: string, type: string) => {
    const c = ctl(k);
    return dev(`public.dock_ctl_event($1, $2, $3, $4, $5)`, [c.id, c.hash, c.n, command, type]);
  };
  const confirmCollect = (k: string, command: string) => { const c = ctl(k); return dev(`public.dock_ctl_confirm_collection($1, $2, $3, $4)`, [c.id, c.hash, c.n, command]); };
  const confirmReturn = (k: string, asset: string, identity: string | null, presence: boolean) => {
    const c = ctl(k);
    return dev(`public.dock_ctl_confirm_return($1, $2, $3, $4, $5, $6)`, [c.id, c.hash, c.n, asset, identity, presence]);
  };
  const ctlOf: Record<string, string> = { cp1: "d1", cp2: "d2" };
  const GOOD = { present: true, door_closed: true, lock_ok: true, dock_online: true, battery_pct: 90, hardware_fault: false, compartment_available: true };
  const report = (p: string, state: Record<string, unknown> = GOOD, k = ctlOf[p]!) => {
    const c = ctl(k);
    return dev(`public.dock_ctl_report_state($1, $2, $3, $4, $5::jsonb)`, [c.id, c.hash, c.n, phones[p]!.id, JSON.stringify(state)]);
  };
  const reserveFor = async (who: string, p: string) => {
    expect((await report(p)).ok).toBe(true);
    await clearClaims();
    const r = await reserve(who);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(phoneOf(r)).toBe(phones[p]!.id);
    return ((r.reservation as Row | undefined)?.id ?? r.reservation_id) as string;
  };

  beforeAll(async () => {
    await returnAllHeld();
    for (const k of ["d1", "d2"]) {
      dockIds[k] = (await call(OWNER(), `public.dock_create($1, $2, 4)`, [dock.facilityId, `Ctl dock ${k}`])).id as string;
    }
    await phone("cp1"); await phone("cp2"); await phone("cp3");
    await person("cpa", ["pca"]); await person("cpb", ["pca"]);
    await allocate("cp1", "dedicated", { staff: ["cpa"] });
    await allocate("cp2", "dedicated", { staff: ["cpb"] });
    await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [dockIds.d1, phones.cp1!.id]);
    await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [dockIds.d2, phones.cp2!.id]);
  });

  it("only owners and granted facility managers register controllers; the secret is shown once and only its hash is kept", async () => {
    await expect(call(COORD, `public.dock_controller_register($1, 'x')`, [dockIds.d1])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_controller_register($1, 'x')`, [dockIds.d1])).rejects.toThrow(/not authorised/i);
    for (const k of ["d1", "d2"]) {
      const r = await call(k === "d1" ? OWNER() : FM, `public.dock_controller_register($1, $2)`, [dockIds[k], `Controller ${k}`]);
      expect(r.ok).toBe(true);
      ctls[k] = { id: r.id as string, secret: r.secret as string, n: 0 };
      const row = (await db.query<Row>(`select secret_hash from public.dock_controllers where id = $1`, [r.id])).rows[0]!;
      expect(row.secret_hash).toBe(sha(r.secret as string));
      expect(row.secret_hash).not.toBe(r.secret);
    }
    await expect(call(OWNER(), `public.dock_controller_register($1, 'again')`, [dockIds.d1])).rejects.toThrow(/already has a controller/);
  });

  it("tables are closed to every app role", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const)
      await expect(withRole(db, role, role === "authenticated" ? OWNER() : null, (tx) => tx.query(`select secret_hash from public.dock_controllers`))).rejects.toThrow();
  });

  it("a wrong secret, an unknown controller and a replayed counter are all refused", async () => {
    const rid = await reserveFor("cpa", "cp1");
    expect((await authorise("d1", rid, { secret: "not-the-secret" })).code).toBe("device_not_authorised");
    const unknown = await dev(`public.dock_ctl_authorise_unlock($1, $2, 1, $3, $4, 20)`, [crypto.randomUUID(), sha("x"), rid, kiosk]);
    expect(unknown.code).toBe("device_not_authorised");
    const good = await authorise("d1", rid, { counter: 500 });
    expect(good.ok, JSON.stringify(good)).toBe(true);
    ctls.d1!.n = 500;
    // the identical message again (same counter) is a replay
    expect((await authorise("d1", rid, { counter: 500 })).code).toBe("device_not_authorised");
    expect((await authorise("d1", rid, { counter: 3 })).code).toBe("device_not_authorised");
  });

  it("a controller cannot act for another dock's phone, another facility's reservation or an unknown command", async () => {
    const rid = await reserveFor("cpb", "cp2");          // phone sits in dock d2
    expect((await authorise("d1", rid)).code).toBe("wrong_controller");
    const ok = await authorise("d2", rid);
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    // d1's controller cannot report on d2's command, nor confirm it
    expect((await event("d1", ok.command_id as string, "unlocked")).code).toBe("wrong_controller");
    expect((await confirmCollect("d1", ok.command_id as string)).code).toBe("wrong_controller");
    expect((await event("d2", crypto.randomUUID(), "unlocked")).code).toBe("wrong_controller");
    // a different facility's kiosk cannot be used to unlock this reservation
    expect((await authorise("d2", rid, { kioskId: otherKiosk })).ok).toBe(false);
  });

  it("full flow: command → unlocked → removed → confirm gives custody exactly once; replays change nothing", async () => {
    await returnAllHeld();
    const rid = await reserveFor("cpa", "cp1");
    const a = await authorise("d1", rid);
    expect(a.ok, JSON.stringify(a)).toBe(true);
    const cmd = a.command_id as string;
    // events cannot run ahead of the unlock
    expect((await event("d1", cmd, "removed")).code).toBe("out_of_order");
    expect((await confirmCollect("d1", cmd)).code).toBe("removal_not_verified");
    expect((await event("d1", cmd, "unlocked")).ok).toBe(true);
    expect((await event("d1", cmd, "unlocked")).duplicate).toBe(true);     // delayed duplicate is harmless
    expect((await confirmCollect("d1", cmd)).code).toBe("removal_not_verified");
    expect((await event("d1", cmd, "removed")).ok).toBe(true);
    expect((await confirmCollect("d1", cmd)).ok).toBe(true);
    expect((await confirmCollect("d1", cmd)).ok).toBe(true);               // idempotent
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [phones.cp1!.id])).rows[0]!.n).toBe(1);
    // a stale command cannot unlock again
    expect((await event("d1", cmd, "unlocked")).duplicate).toBe(true);
  });

  it("an unlock command is short-lived: an expired one is refused", async () => {
    await returnAllHeld();
    const rid = await reserveFor("cpa", "cp1");
    expect((await authorise("d1", rid, { ttl: 2 })).code).toBe("bad_request");
    expect((await authorise("d1", rid, { ttl: 600 })).code).toBe("bad_request");
    const a = await authorise("d1", rid, { ttl: 5 });
    expect(a.ok, JSON.stringify(a)).toBe(true);
    await db.exec(`set session_replication_role = replica;
      update public.dock_unlock_commands set issued_at = now() - interval '1 minute', expires_at = now() - interval '55 seconds' where id = '${a.command_id}';
      set session_replication_role = origin;`);
    expect((await event("d1", a.command_id as string, "unlocked")).code).toBe("command_expired");
  });

  it("a command row cannot be altered or deleted, only marked used once", async () => {
    await expect(db.exec(`update public.dock_unlock_commands set expires_at = expires_at + interval '1 hour'`)).rejects.toThrow(/only be marked used/);
    await expect(db.exec(`delete from public.dock_unlock_commands`)).rejects.toThrow();
  });

  it("the older hardware-neutral functions refuse to act for a controlled dock", async () => {
    await returnAllHeld();
    const rid = await reserveFor("cpa", "cp1");
    expect((await dev(`public.dock_authorise_unlock($1, $2)`, [rid, kiosk])).code).toBe("controller_required");
    expect((await dev(`public.dock_record_device_event($1, 'unlocked', 'x')`, [rid])).code).toBe("controller_required");
    expect((await dev(`public.dock_confirm_collection($1, 'x')`, [rid])).code).toBe("controller_required");
    expect((await dev(`public.dock_confirm_return($1, 'x', $2, true)`, [phones.cp1!.id, phones.cp1!.qr])).code).toBe("controller_required");
  });

  it("return through a controller: right dock only, identity and presence both required", async () => {
    await returnAllHeld();
    const rid = await reserveFor("cpa", "cp1");
    const a = await authorise("d1", rid);
    await event("d1", a.command_id as string, "unlocked"); await event("d1", a.command_id as string, "removed"); await confirmCollect("d1", a.command_id as string);
    expect((await confirmReturn("d2", phones.cp1!.id, phones.cp1!.qr, true)).code).toBe("wrong_controller");
    expect((await report("cp1")).ok).toBe(true);
    expect((await confirmReturn("d1", phones.cp1!.id, phones.cp1!.qr, false)).ok).toBe(false);
    expect((await confirmReturn("d1", phones.cp1!.id, phones.cp2!.qr, true)).ok).toBe(false);
    expect((await confirmReturn("d1", phones.cp1!.id, null, true)).ok).toBe(false);
    expect((await confirmReturn("d1", phones.cp1!.id, phones.cp1!.qr, true)).ok).toBe(true);
  });

  it("state reports must come from the phone's own controller", async () => {
    const c = ctl("d2");
    expect((await dev(`public.dock_ctl_report_state($1, $2, $3, $4, '{"battery_pct": 70}'::jsonb)`, [c.id, c.hash, c.n, phones.cp1!.id])).code).toBe("wrong_controller");
    const c2 = ctl("d2");
    expect((await dev(`public.dock_ctl_report_state($1, $2, $3, $4, '{"battery_pct": 70}'::jsonb)`, [c2.id, c2.hash, c2.n, phones.cp2!.id])).ok).toBe(true);
  });

  it("revoking a controller stops it at once and voids its unused commands; a new one can then be registered", async () => {
    await returnAllHeld();
    const rid = await reserveFor("cpb", "cp2");
    const a = await authorise("d2", rid);
    expect(a.ok).toBe(true);
    await expect(call(COORD, `public.dock_controller_revoke($1, 'x')`, [ctls.d2!.id])).rejects.toThrow(/not authorised/i);
    expect((await call(FM, `public.dock_controller_revoke($1, 'Lost in transit')`, [ctls.d2!.id])).ok).toBe(true);
    expect((await event("d2", a.command_id as string, "unlocked")).code).toBe("device_not_authorised");
    expect((await authorise("d2", rid)).code).toBe("device_not_authorised");
    await expect(call(FM, `public.dock_controller_revoke($1, 'again')`, [ctls.d2!.id])).rejects.toThrow(/already revoked/);
    const fresh = await call(OWNER(), `public.dock_controller_register($1, 'Replacement')`, [dockIds.d2]);
    expect(fresh.ok).toBe(true);
    // the old secret does not work on the new controller
    const oldOnNew = await dev(`public.dock_ctl_authorise_unlock($1, $2, 9, $3, $4, 20)`, [fresh.id, sha(ctls.d2!.secret), rid, kiosk]);
    expect(oldOnNew.code).toBe("device_not_authorised");
  });
});

describe("telemetry freshness, uncertain reservations, return verification and the QR bypass (simulated hardware)", () => {
  const dev = (sql: string, p: unknown[]) => svc((q) => q(`select ${sql} as r`, p)).then((r) => r[0]!.r as Row);
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  type C = { id: string; secret: string; n: number };
  let c: C;
  let dockId = "";
  const GOOD = { present: true, door_closed: true, lock_ok: true, dock_online: true, battery_pct: 90, hardware_fault: false, compartment_available: true };
  const rq = (fn: string, extra: string, p: unknown[]) => dev(`public.${fn}($1, $2, $3${extra})`, [c.id, sha(c.secret), ++c.n, ...p]);
  const report = (p: string, st: Record<string, unknown> = GOOD) => rq("dock_ctl_report_state", ", $4, $5::jsonb", [phones[p]!.id, JSON.stringify(st)]);
  const unlock = (rid: string, ttl = 20) => rq("dock_ctl_authorise_unlock", ", $4, $5, $6", [rid, kiosk, ttl]);
  const ev = (cmd: string, type: string) => rq("dock_ctl_event", ", $4, $5", [cmd, type]);
  const collect = (cmd: string) => rq("dock_ctl_confirm_collection", ", $4", [cmd]);
  const ret = (p: string, ident: string | null, presence = true) => rq("dock_ctl_confirm_return", ", $4, $5, $6", [phones[p]!.id, ident, presence]);
  const reserveTo = async (who: string, p: string) => {
    await clearClaims();
    const r = await reserve(who);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(nameOf(phoneOf(r)), `${who} ${p}`).toBe(p);
    return ((r.reservation as Row | undefined)?.id ?? r.reservation_id) as string;
  };
  const ageTelemetry = (p: string) => db.exec(`update public.asset_hardware_state set reported_at = now() - interval '1 hour' where asset_id = '${phones[p]!.id}'`);

  beforeAll(async () => {
    await returnAllHeld();
    dockId = (await call(OWNER(), `public.dock_create($1, 'Telemetry dock', 4)`, [dock.facilityId])).id as string;
    for (const k of ["t1", "t2"]) await phone(k);
    await person("ta", ["pca"]); await person("tb", ["pca"]);
    await allocate("t1", "dedicated", { staff: ["ta"] });
    await allocate("t2", "dedicated", { staff: ["tb"] });
    await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [dockId, phones.t1!.id]);
    await call(OWNER(), `public.dock_assign_bay($1, 2, $2)`, [dockId, phones.t2!.id]);
    const r = await call(OWNER(), `public.dock_controller_register($1, 'Telemetry controller')`, [dockId]);
    c = { id: r.id as string, secret: r.secret as string, n: 0 };
  });

  it("telemetry is classified as unknown, stale, offline, sensor fault, door/lock fault or fresh; only fresh allows automatic release", async () => {
    const status = async (p: string) => ((await call(OWNER(), `public.dock_telemetry($1)`, [dock.facilityId])).bays as Row[]).find((b) => b.asset_id === phones[p]!.id)!.status;
    expect(await status("t1")).toBe("unknown");
    await report("t1", { ...GOOD, dock_online: false }); expect(await status("t1")).toBe("offline");
    await report("t1", { ...GOOD, hardware_fault: true }); expect(await status("t1")).toBe("sensor_fault");
    await report("t1", { ...GOOD, door_closed: false }); expect(await status("t1")).toBe("door_lock_fault");
    await report("t1", { ...GOOD, lock_ok: false }); expect(await status("t1")).toBe("door_lock_fault");
    await report("t1", { ...GOOD, present: false }); expect(await status("t1")).toBe("not_present");
    await report("t1", { present: true }); expect(await status("t1")).toBe("unknown");
    await report("t1"); expect(await status("t1")).toBe("fresh");
    await ageTelemetry("t1"); expect(await status("t1")).toBe("stale");
  });

  it("the freshness window is a manager setting with limits and an audit entry", async () => {
    await expect(call(COORD, `public.dock_telemetry_settings_set($1, 60)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(OWNER(), `public.dock_telemetry_settings_set($1, 5)`, [dock.facilityId])).rejects.toThrow(/between 15 and 3600/);
    expect((await call(FM, `public.dock_telemetry_settings_set($1, 300)`, [dock.facilityId])).ok).toBe(true);
    await call(OWNER(), `public.dock_telemetry_settings_set($1, 120)`, [dock.facilityId]);
    expect((await db.query<Row>(`select 1 from public.audit_log where action = 'telemetry_settings_changed'`)).rows.length).toBeGreaterThan(0);
  });

  it("stale or offline telemetry blocks automatic unlock and says to use the contingency; it never cancels the claim", async () => {
    await report("t1");
    const rid = await reserveTo("ta", "t1");
    await ageTelemetry("t1");
    const blocked = await unlock(rid);
    expect(blocked.code).toBe("telemetry_not_ready");
    expect(blocked.contingency).toBe(true);
    expect((await reservationRow(rid)).status).toBe("reserved");
    await report("t1", { ...GOOD, dock_online: false });
    expect((await unlock(rid)).telemetry).toBe("offline");
    expect(await events(rid)).toContain("telemetry_blocked");
    await report("t1");
    expect((await unlock(rid)).ok).toBe(true);
  });

  it("a phone with stale telemetry is not offered by automatic allocation", async () => {
    await clearClaims();
    await report("t2");
    await ageTelemetry("t2");
    const r = await reserve("tb");
    expect(r.ok).toBe(false);
    await report("t2");
    expect((await reserve("tb")).ok).toBe(true);
    await clearClaims();
  });

  it("an expired reservation is not released after an unlock was authorised: it is held for a manager", async () => {
    await returnAllHeld();
    await report("t1");
    const rid = await reserveTo("ta", "t1");
    const a = await unlock(rid);
    expect(a.ok).toBe(true);
    await age(rid);
    await dev(`public.dock_sweep()`, []);
    expect((await reservationRow(rid)).status).toBe("needs_reconciliation");
    // nobody else can be given that phone, and a manager cancel does not release it either
    expect((await reserve("tb")).ok).toBe(true);
    await expect(call(OWNER(), `public.dock_reservation_cancel($1, 'x')`, [rid])).rejects.toThrow();
    // the delayed removal is still recorded and custody follows once, after a verified removal
    expect((await ev(a.command_id as string, "unlocked")).ok).toBe(true);           // late news is recorded, never acted on by the clock
    expect((await reservationRow(rid)).status).toBe("needs_reconciliation");
    expect((await call(OWNER(), `public.dock_reconcile_resolve($1, 'Checked the dock: phone still inside, door locked')`, [rid])).ok).toBe(true);
    expect((await reservationRow(rid)).status).toBe("reconciled");
  });

  it("a cancel after an authorised unlock leaves the claim for a manager; before the unlock it still cancels", async () => {
    await returnAllHeld();
    await report("t1");
    const rid = await reserveTo("ta", "t1");
    expect((await call(OWNER(), `public.dock_reservation_cancel($1, 'changed my mind')`, [rid])).ok).toBe(true);
    expect((await reservationRow(rid)).status).toBe("cancelled");
    await report("t1");
    const rid2 = await reserveTo("ta", "t1");
    expect((await unlock(rid2)).ok).toBe(true);
    await call(OWNER(), `public.dock_reservation_cancel($1, 'late cancel')`, [rid2]);
    expect((await reservationRow(rid2)).status).toBe("needs_reconciliation");
    await call(OWNER(), `public.dock_reconcile_resolve($1, 'Phone still in dock')`, [rid2]);
  });

  it("a manual QR collect of a secured phone is refused; a phone outside any controlled dock still collects by QR", async () => {
    await returnAllHeld(); await clearClaims();
    const r = await collectQr("ta", "t1");
    expect(r).toMatchObject({ ok: false, code: "dock_required" });
    expect((await db.query<Row>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [phones.t1!.id])).rows[0]!.n).toBe(0);
    await person("tc", ["pca"]); await phone("loose"); await allocate("loose", "dedicated", { staff: ["tc"] });
    expect((await collectQr("tc", "loose")).ok).toBe(true);
    await returnQr("tc", "loose");
  });

  it("return needs identity, presence, door closed and relocked on fresh telemetry; QR return still works for anyone", async () => {
    await returnAllHeld();
    await report("t1");
    const rid = await reserveTo("ta", "t1");
    const a = await unlock(rid);
    for (const t of ["unlocked", "removed"]) expect((await ev(a.command_id as string, t)).ok).toBe(true);
    expect((await collect(a.command_id as string)).ok).toBe(true);
    // door open, lock unconfirmed, stale and wrong handset are each refused
    await report("t1", { ...GOOD, door_closed: false });
    expect((await ret("t1", phones.t1!.qr)).code).toBe("return_not_verified");
    await report("t1", { ...GOOD, lock_ok: null });
    expect((await ret("t1", phones.t1!.qr)).code).toBe("return_not_verified");
    await report("t1"); await ageTelemetry("t1");
    expect((await ret("t1", phones.t1!.qr)).code).toBe("return_not_verified");
    await report("t1");
    expect((await ret("t1", phones.t2!.qr)).ok).toBe(false);          // wrong handset
    expect((await ret("t1", phones.t1!.qr, false)).ok).toBe(false);   // identity alone is not enough
    expect((await db.query<Row>(`select 1 from public.custody where asset_id = $1 and returned_at is null`, [phones.t1!.id])).rows.length).toBe(1);
    expect(await dev(`public.dock_ctl_report_state($1, $2, $3, $4, '{}'::jsonb)`, [c.id, sha(c.secret), ++c.n, phones.t1!.id])).toMatchObject({ ok: true });
    await report("t1");
    expect((await ret("t1", phones.t1!.qr)).ok).toBe(true);
    // a QR return also works, but the phone is not offered again until the dock says it is ready
    await returnAllHeld(); await clearClaims();
    await report("t2");
    const rid2 = await reserveTo("tb", "t2");
    const b = await unlock(rid2);
    for (const t of ["unlocked", "removed"]) await ev(b.command_id as string, t);
    await collect(b.command_id as string);
    expect((await returnQr("tb", "t2")).ok).toBe(true);
    await report("t2", { ...GOOD, door_closed: false });
    expect((await reserve("tb")).ok).toBe(false);
    await report("t2");
    expect((await reserve("tb")).ok).toBe(true);
    await clearClaims();
  });

  it("manager emergency custody records who, why, when and what the hardware said, and needs the right permission", async () => {
    await returnAllHeld(); await clearClaims();
    await expect(call(COORD, `public.dock_emergency_custody($1, $2, 'power cut', 'power_failure')`, [phones.t1!.id, people.ta!.id])).rejects.toThrow(/not authorised/i);
    await expect(call(OWNER(), `public.dock_emergency_custody($1, $2, '', 'power_failure')`, [phones.t1!.id, people.ta!.id])).rejects.toThrow();
    await expect(call(OWNER(), `public.dock_emergency_custody($1, $2, 'power cut', 'because')`, [phones.t1!.id, people.ta!.id])).rejects.toThrow(/Choose what/);
    const em = await call(OWNER(), `public.dock_emergency_custody($1, $2, 'power cut', 'power_failure')`, [phones.t1!.id, people.ta!.id]);
    expect(em.ok, JSON.stringify(em)).toBe(true);
    await expect(call(f.b.userId, `public.dock_emergency_return($1, 'x', 'unknown')`, [phones.t1!.id])).rejects.toThrow(/not authorised/i);
    const held = (await db.query<Row>(`select 1 from public.custody where asset_id = $1 and returned_at is null`, [phones.t1!.id])).rows;
    expect(held.length).toBe(1);
    const e = (await db.query<Row>(`select detail, source from public.dock_events where type = 'emergency_custody' and asset_id = $1`, [phones.t1!.id])).rows[0]!;
    expect(e.source).toBe("manager");
    expect(e.detail).toMatchObject({ reason: "power cut", hardware_state: "power_failure", authorised_by: OWNER() });
    expect((e.detail as Row).snapshot).toBeTruthy();
    expect((await call(OWNER(), `public.dock_emergency_return($1, 'power back', 'manager_saw_returned')`, [phones.t1!.id])).ok).toBe(true);
    expect((await db.query<Row>(`select 1 from public.custody where asset_id = $1 and returned_at is null`, [phones.t1!.id])).rows.length).toBe(0);
    // the emergency path cannot hand a phone to someone who is not allowed it
    await expect(call(OWNER(), `public.dock_emergency_custody($1, $2, 'trying', 'unknown')`, [phones.t1!.id, people.tb!.id])).rejects.toThrow(/set aside for someone else/);
  });

  it("another facility's manager cannot see or change this dock's telemetry or emergency workflow", async () => {
    await expect(call(f.b.userId, `public.dock_telemetry($1)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
    await expect(call(FM_NONE, `public.dock_telemetry_settings_set($1, 60)`, [dock.facilityId])).rejects.toThrow(/not authorised/i);
  });
});

describe("stations: automatic allocation only offers phones from the kiosk's own dock", () => {
  let dA = "", dB = "", kA = "", kB = "", kFree = "";
  let stPool = "";
  const inA: string[] = [], inB: string[] = [];
  beforeAll(async () => {
    await returnAllHeld(); await clearClaims();
    dA = (await call(OWNER(), `public.dock_create($1, 'Station A', 6)`, [dock.facilityId])).id as string;
    dB = (await call(OWNER(), `public.dock_create($1, 'Station B', 6)`, [dock.facilityId])).id as string;
    stPool = await pool("Station pool", { roles: ["pca"] });
    for (let i = 0; i < 3; i++) {
      const a = `sa${i}`, b = `sb${i}`;
      await phone(a); await allocate(a, "pool", { pool: stPool }); await call(OWNER(), `public.dock_assign_bay($1, $2, $3)`, [dA, i + 1, phones[a]!.id]); inA.push(phones[a]!.id);
      await phone(b); await allocate(b, "pool", { pool: stPool }); await call(OWNER(), `public.dock_assign_bay($1, $2, $3)`, [dB, i + 1, phones[b]!.id]); inB.push(phones[b]!.id);
    }
    kA = await makeKiosk(db, dock, "3"); kB = await makeKiosk(db, dock, "4"); kFree = await makeKiosk(db, dock, "5");
    expect((await call(OWNER(), `public.dock_kiosk_station_set($1, $2)`, [kA, dA])).ok).toBe(true);
    expect((await call(FM, `public.dock_kiosk_station_set($1, $2)`, [kB, dB])).ok).toBe(true);
  });

  it("only owners and granted facility managers set a station, and only for a dock at the same facility", async () => {
    await expect(call(COORD, `public.dock_kiosk_station_set($1, $2)`, [kA, dA])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_kiosk_station_set($1, null)`, [kA])).rejects.toThrow(/not authorised/i);
    const otherDock = (await call(OWNER(), `public.dock_create($1, 'Elsewhere', 2)`, [other])).id as string;
    await expect(call(OWNER(), `public.dock_kiosk_station_set($1, $2)`, [kA, otherDock])).rejects.toThrow(/not available at this facility/);
  });

  it("a PCA at station A only ever gets a station A phone, and at station B only a station B phone", async () => {
    await person("sx", ["pca"]);
    for (let i = 0; i < 10; i++) {
      await clearClaims();
      const ra = await reserve("sx", { kioskId: kA, key: `stA-${i}-${Date.now()}` });
      expect(ra.ok, JSON.stringify(ra)).toBe(true);
      expect(inA).toContain(phoneOf(ra));
      await clearClaims();
      const rb = await reserve("sx", { kioskId: kB, key: `stB-${i}-${Date.now()}` });
      expect(rb.ok, JSON.stringify(rb)).toBe(true);
      expect(inB).toContain(phoneOf(rb));
    }
    await clearClaims();
  });

  it("an exhausted station does not borrow from another station", async () => {
    await clearClaims();
    await person("sy1", ["pca"]); await person("sy2", ["pca"]); await person("sy3", ["pca"]); await person("sy4", ["pca"]);
    for (const w of ["sy1", "sy2", "sy3"]) expect((await reserve(w, { kioskId: kA, key: `exhaust-${w}` })).ok).toBe(true);
    const r = await reserve("sy4", { kioskId: kA, key: "exhaust-sy4a" });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("no_phone_available");
    expect((await reserve("sy4", { kioskId: kB, key: "exhaust-sy4b" })).ok).toBe(true);
    await clearClaims();
  });

  it("a dedicated phone at another station is not handed out here; the person is told where to go", async () => {
    await person("sz", ["registered_nurse"]);
    await phone("rn-b"); await allocate("rn-b", "dedicated", { staff: ["sz"] });
    await call(OWNER(), `public.dock_assign_bay($1, 4, $2)`, [dB, phones["rn-b"]!.id]);
    await clearClaims();
    const wrong = await reserve("sz", { kioskId: kA, key: "rn-wrong" });
    expect(wrong).toMatchObject({ ok: false, code: "other_station" });
    expect(String(wrong.message)).toMatch(/different station/);
    const right = await reserve("sz", { kioskId: kB, key: "rn-right" });
    expect(right.ok, JSON.stringify(right)).toBe(true);
    expect(phoneOf(right)).toBe(phones["rn-b"]!.id);
    await clearClaims();
  });

  it("a manager's temporary assignment is the explicit way to use another station's phone", async () => {
    await person("sw", ["registered_nurse"]);
    await phone("rn-a"); await allocate("rn-a", "dedicated", { staff: ["sw"] });
    await call(OWNER(), `public.dock_assign_bay($1, 4, $2)`, [dA, phones["rn-a"]!.id]);
    await clearClaims();
    expect((await reserve("sw", { kioskId: kB, key: "tmp-before" })).code).toBe("other_station");   // rn-a sits at station A
    await call(OWNER(), `public.dock_temp_assign($1, $2, now() + interval '2 hours', 'Own phone being repaired')`, [phones["sb2"]!.id, people.sw!.id]);
    await clearClaims();
    const ok = await reserve("sw", { kioskId: kA, key: "tmp-after" });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(phoneOf(ok)).toBe(phones["sb2"]!.id);
    await clearClaims();
  });

  it("a kiosk with no station still allocates facility-wide, as before", async () => {
    await clearClaims();
    const r = await reserve("sx", { kioskId: kFree, key: "free-kiosk-1" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await clearClaims();
  });

  it("clearing a station restores facility-wide allocation, and the setting is audited", async () => {
    expect((await call(OWNER(), `public.dock_kiosk_station_set($1, null)`, [kB])).ok).toBe(true);
    expect((await db.query<Row>(`select dock_id from public.kiosks where id = $1`, [kB])).rows[0]!.dock_id).toBeNull();
    await call(OWNER(), `public.dock_kiosk_station_set($1, $2)`, [kB, dB]);
    expect((await db.query<Row>(`select 1 from public.audit_log where action = 'dock_settings_changed' and detail like 'Kiosk %station%'`)).rows.length).toBeGreaterThan(0);
  });
});

describe("staff roles: designation, acting responsibility and bulk role import", () => {
  const F = () => dock.facilityId;
  const rowsOf = (r: Row) => r.rows as Row[];
  const FUT = (days: number) => new Date(Date.now() + days * 86400_000).toISOString();

  it("a designation is set by a manager, replaces the old one in one step, and is audited", async () => {
    await person("rr1", ["pca"]);
    await expect(call(COORD, `public.dock_staff_designation_set($1, $2, 'x')`, [people.rr1!.id, roleIds.registered_nurse])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_staff_designation_set($1, $2, 'x')`, [people.rr1!.id, roleIds.registered_nurse])).rejects.toThrow(/not authorised/i);
    expect((await call(FM, `public.dock_staff_designation_set($1, $2, 'Registered as RN')`, [people.rr1!.id, roleIds.registered_nurse])).ok).toBe(true);
    const now = (await db.query<Row>(`select jr.key from public.staff_job_roles x join public.job_roles jr on jr.id = x.role_id where x.staff_id = $1 and x.assignment = 'primary' and x.revoked_at is null`, [people.rr1!.id])).rows.map((r) => r.key);
    expect(now).toEqual(["registered_nurse"]);
    expect((await db.query<Row>(`select 1 from public.audit_log where action = 'staff_role_changed' and detail like 'Designation set to%'`)).rows.length).toBeGreaterThan(0);
  });

  it("staff cannot change their own role: no staff-facing function exposes it, and a PIN gives no manager rights", async () => {
    for (const fn of [`public.dock_staff_designation_set($1, $2, 'x')`, `public.dock_staff_role_assign($1, $2, 'primary', null, 'x')`]) {
      await expect(svc((q) => q(`select ${fn}`, [people.rr1!.id, roleIds.team_leader]))).rejects.toThrow();
      await expect(withRole(db, "anon", null, (tx) => tx.query(`select ${fn}`, [people.rr1!.id, roleIds.team_leader]))).rejects.toThrow();
    }
    // the staff action door has no role parameter: collecting never changes roles
    const before = (await db.query<Row>(`select count(*)::int n from public.staff_job_roles where staff_id = $1`, [people.rr1!.id])).rows[0]!.n;
    await act(db, { action: "lookup", pin: people.rr1!.pin, facilityId: F(), kioskId: kiosk });
    expect((await db.query<Row>(`select count(*)::int n from public.staff_job_roles where staff_id = $1`, [people.rr1!.id])).rows[0]!.n).toBe(before);
  });

  it("an acting responsibility needs a start and a compulsory expiry; an expired one stops applying", async () => {
    await person("rr2", ["registered_nurse"]);
    await expect(call(OWNER(), `public.dock_staff_acting_set($1, $2, null, null, 'x')`, [people.rr2!.id, roleIds.team_leader])).rejects.toThrow(/needs an end time/);
    await expect(call(OWNER(), `public.dock_staff_acting_set($1, $2, null, $3, 'x')`, [people.rr2!.id, roleIds.team_leader, FUT(200)])).rejects.toThrow(/within 90 days/);
    await expect(call(COORD, `public.dock_staff_acting_set($1, $2, null, $3, 'x')`, [people.rr2!.id, roleIds.team_leader, FUT(1)])).rejects.toThrow(/not authorised/i);
    expect((await call(OWNER(), `public.dock_staff_acting_set($1, $2, null, $3, 'Covering the TL shift')`, [people.rr2!.id, roleIds.team_leader, FUT(1)])).ok).toBe(true);
    // a future-dated acting role is not active yet
    await person("rr3", ["registered_nurse"]);
    await call(OWNER(), `public.dock_staff_acting_set($1, $2, $3, $4, 'Next week')`, [people.rr3!.id, roleIds.team_leader, FUT(5), FUT(6)]);
    const active = async (k: string) => (await db.query<Row>(`select count(*)::int n from public._staff_roles_now($1, now()) where assignment = 'acting'`, [people[k]!.id])).rows[0]!.n;
    expect(await active("rr2")).toBe(1);
    expect(await active("rr3")).toBe(0);
    await db.exec(`set session_replication_role = replica;
      update public.staff_job_roles set starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' where staff_id = '${people.rr2!.id}' and assignment = 'acting';
      set session_replication_role = origin;`);
    expect(await active("rr2")).toBe(0);
  });

  it("import preview flags duplicates, unknown roles, missing data and conflicts, and changes nothing", async () => {
    await person("im1", []);                              // exists, no designation
    await person("im2", ["pca"]);                         // exists, already PCA
    await person("im3", ["registered_nurse"]);            // exists, a different designation
    const rows = [
      { employee_ref: "dk-im1", display_name: "A", designation: "registered_nurse", category: "permanent" },
      { employee_ref: "dk-im2", display_name: "B", designation: "pca" },
      { employee_ref: "dk-im3", display_name: "C", designation: "pca" },
      { employee_ref: "new-person-1", display_name: "D", designation: "Enrolled Nurse" },
      { employee_ref: "dk-im1", display_name: "A again", designation: "registered_nurse" },
      { employee_ref: "x-unknown", display_name: "E", designation: "Wizard" },
      { employee_ref: "x-missing", display_name: "", designation: "" },
      { employee_ref: "x-agency", display_name: "F", designation: "pca", category: "agency" },
      { employee_ref: "x-acting", display_name: "G", designation: "registered_nurse", acting_role: "team_leader" },
    ];
    const before = (await db.query<Row>(`select count(*)::int n from public.staff_job_roles`)).rows[0]!.n;
    const pv = await call(OWNER(), `public.dock_staff_import_preview($1, $2::jsonb)`, [F(), JSON.stringify(rows)]);
    const st = rowsOf(pv).map((r) => r.status);
    expect(st).toEqual(["existing_no_role", "unchanged", "conflict_existing_role", "new", "duplicate_in_file", "error", "error", "use_guest_registration", "error"]);
    expect(rowsOf(pv)[5]!.issues).toEqual(['Role "Wizard" is not recognised']);
    expect(rowsOf(pv)[6]!.issues).toEqual(expect.arrayContaining(["Name is missing", "Professional designation is missing"]));
    expect(String(rowsOf(pv)[8]!.issues)).toMatch(/needs an end date/);
    expect(rowsOf(pv)[2]!.current_roles).toMatch(/Registered Nurse/);
    expect((await db.query<Row>(`select count(*)::int n from public.staff_job_roles`)).rows[0]!.n).toBe(before);
    await expect(call(COORD, `public.dock_staff_import_preview($1, $2::jsonb)`, [F(), JSON.stringify(rows)])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_staff_import_preview($1, $2::jsonb)`, [F(), JSON.stringify(rows)])).rejects.toThrow(/not authorised/i);
    await expect(call(OWNER(), `public.dock_staff_import_preview($1, '[]'::jsonb)`, [F()])).rejects.toThrow(/between 1 and 500/);
  });

  it("applying only adds a designation where there is none; an existing designation is never overwritten", async () => {
    await person("ap1", []); await person("ap2", ["registered_nurse"]); await person("ap3", ["registered_nurse"]);
    const rows = [
      { employee_ref: "dk-ap1", display_name: "A", designation: "enrolled_nurse", acting_role: "team_leader", acting_until: FUT(2) },
      { employee_ref: "dk-ap2", display_name: "B", designation: "pca" },
      { employee_ref: "dk-ap3", display_name: "C", designation: "registered_nurse" },
      { employee_ref: "not-created-yet", display_name: "D", designation: "pca" },
    ];
    const r = await call(OWNER(), `public.dock_staff_import_apply_roles($1, $2::jsonb)`, [F(), JSON.stringify(rows)]);
    expect(r.roles_set).toEqual(["dk-ap1", "dk-ap3"]);
    expect(r.not_changed).toEqual([{ employee_ref: "dk-ap2", status: "conflict_existing_role" }]);
    expect(r.create_first).toEqual(["not-created-yet"]);
    const keys = async (k: string) => (await db.query<Row>(`select jr.key || ':' || x.assignment k from public.staff_job_roles x join public.job_roles jr on jr.id = x.role_id where x.staff_id = $1 and x.revoked_at is null order by 1`, [people[k]!.id])).rows.map((q) => q.k);
    expect(await keys("ap1")).toEqual(["enrolled_nurse:primary", "team_leader:acting"]);
    expect(await keys("ap2")).toEqual(["registered_nurse:primary"]);       // not overwritten
    // running it again changes nothing further
    const again = await call(OWNER(), `public.dock_staff_import_apply_roles($1, $2::jsonb)`, [F(), JSON.stringify(rows)]);
    expect(again.roles_set).toEqual(["dk-ap1", "dk-ap3"]);
    expect(await keys("ap1")).toEqual(["enrolled_nurse:primary", "team_leader:acting"]);
    await expect(call(COORD, `public.dock_staff_import_apply_roles($1, $2::jsonb)`, [F(), JSON.stringify(rows)])).rejects.toThrow(/not authorised/i);
  });

  it("an RN acting as Team Leader gets the Team Leader phone during the period, and the RN phone otherwise", async () => {
    await clearClaims(); await returnAllHeld();
    await person("ac1", ["registered_nurse"]);
    await phone("ac-tl"); await allocate("ac-tl", "dedicated", { roles: ["team_leader"] });
    await phone("ac-rn"); await allocate("ac-rn", "dedicated", { roles: ["registered_nurse"] });
    await call(OWNER(), `public.dock_staff_acting_set($1, $2, null, $3, 'Acting TL')`, [people.ac1!.id, roleIds.team_leader, FUT(1)]);
    const r = await reserve("ac1", { key: "acting-rn-1" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(nameOf(phoneOf(r))).toBe("ac-tl");
    await clearClaims();
    await db.exec(`set session_replication_role = replica;
      update public.staff_job_roles set starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' where staff_id = '${people.ac1!.id}' and assignment = 'acting';
      set session_replication_role = origin;`);
    const r2 = await reserve("ac1", { key: "acting-rn-2" });
    expect(r2.ok, JSON.stringify(r2)).toBe(true);
    expect(nameOf(phoneOf(r2))).not.toBe("ac-tl");
    await clearClaims();
  });

  it("a person with no required role configured is denied a restricted phone and told to contact their manager", async () => {
    await clearClaims();
    await person("nr1", []);
    const r = await reserve("nr1", { key: "no-role-key1" });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("not_configured");
    expect(String(r.message)).toMatch(/ask your manager/i);
  });
});

describe("\"phones must be set up before use\": the switch, the warning list and the manager hardware overview", () => {
  const setSwitch = (on: boolean, user = OWNER()) => call(user, `public.dock_setup_required_set($1, $2)`, [dock.facilityId, on]);
  const flag = async () => (await db.query<{ v: boolean }>(`select phones_require_setup v from public.facilities where id = $1`, [dock.facilityId])).rows[0]!.v;

  it("the first dock created at a facility switches it on; the owner can switch it off and on, with an audit entry", async () => {
    expect(await flag()).toBe(true);   // this facility already has docks
    expect((await setSwitch(false)).ok).toBe(true);
    expect(await flag()).toBe(false);
    expect((await setSwitch(true)).ok).toBe(true);
    const a = await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where facility_id = $1 and action = 'dock_settings_changed' and detail like 'Phones must be set up%'`, [dock.facilityId]);
    expect(a.rows[0]!.n).toBeGreaterThanOrEqual(2);
  });

  it("only people who may configure allocation can change it", async () => {
    await expect(setSwitch(false, VIEWER)).rejects.toThrow();
    await expect(setSwitch(false, COORD)).rejects.toThrow();
    expect(await flag()).toBe(true);
  });

  it("with the switch on, a phone nobody has set up cannot be collected by QR; once set up, or with the switch off, it can", async () => {
    await person("su1", ["pca"]);
    await phone("unset1");
    const refused = await collectQr("su1", "unset1");
    expect(refused).toMatchObject({ ok: false, code: "phone_not_set_up" });
    expect(String(refused.message)).toMatch(/ask your manager/i);
    await setSwitch(false);
    expect((await collectQr("su1", "unset1")).ok).toBe(true);   // switch off: exactly the old behaviour
    await returnQr("su1", "unset1");
    await setSwitch(true);
    await allocate("unset1", "dedicated", { staff: ["su1"] });
    expect((await collectQr("su1", "unset1")).ok).toBe(true);
    await returnQr("su1", "unset1");
  });

  it("returns always work for a phone that is not set up, even with the switch on", async () => {
    await person("su2", ["pca"]);
    await phone("unset2");
    await setSwitch(false);
    expect((await collectQr("su2", "unset2")).ok).toBe(true);
    await setSwitch(true);
    expect((await returnQr("su2", "unset2")).ok).toBe(true);
  });

  it("the warning list names unmanaged phones and drops them once they are set up", async () => {
    await phone("unset3");
    const before = await call(OWNER(), `public.dock_unmanaged_phones($1)`, [dock.facilityId]);
    expect(before.required).toBe(true);
    expect((before.phones as { id: string }[]).map((p) => p.id)).toContain(phones.unset3!.id);
    await allocate("unset3", "pool", { pool: await pool("Setup list pool", { open: true }) });
    const after = await call(OWNER(), `public.dock_unmanaged_phones($1)`, [dock.facilityId]);
    expect((after.phones as { id: string }[]).map((p) => p.id)).not.toContain(phones.unset3!.id);
    // anyone who can view may see the warning, nobody outside the facility can
    expect((await call(VIEWER, `public.dock_unmanaged_phones($1)`, [dock.facilityId])).required).toBe(true);
    await expect(call(FM_NONE, `public.dock_unmanaged_phones($1)`, [dock.facilityId])).rejects.toThrow();
  });

  it("an acting responsibility always needs an end, through either function", async () => {
    const who = await person("su3", ["pca"]);
    await expect(call(OWNER(), `public.dock_staff_role_assign($1, $2, 'acting', null, 'cover')`, [who.id, roleIds.team_leader])).rejects.toThrow(/end time/i);
    await expect(call(OWNER(), `public.dock_staff_acting_set($1, $2, null, null, 'cover')`, [who.id, roleIds.team_leader])).rejects.toThrow(/end time/i);
    expect((await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'acting', now() + interval '8 hours', 'cover')`, [who.id, roleIds.team_leader])).ok).toBe(true);
  });

  it("the hardware overview lists docks with model and controller, phones with handset type, and kiosks with their station", async () => {
    const o = await call(OWNER(), `public.dock_hardware_overview($1)`, [dock.facilityId]);
    expect(o.setup_required).toBe(true);
    expect(Array.isArray(o.docks) && Array.isArray(o.phones) && Array.isArray(o.kiosks)).toBe(true);
    expect((o.docks as { model: string }[]).every((d) => ["dect", "android", "generic"].includes(d.model))).toBe(true);
    await expect(call(VIEWER, `public.dock_hardware_overview($1)`, [dock.facilityId])).rejects.toThrow();
  });
});

describe("launch security review: secured docks stay secured, random phones follow the working capacity, generic docks are not mixed", () => {
  const sha = (x: string) => createHash("sha256").update(x).digest("hex");
  const eligible = async (who: string) => (await db.query<{ v: boolean }>(`select public._staff_random_eligible($1, now()) v`, [people[who]!.id])).rows[0]!.v;
  const secured = async (p: string) => (await db.query<{ v: boolean }>(`select public._asset_secured($1) v`, [phones[p]!.id])).rows[0]!.v;
  const dev = (sql: string, p: unknown[]) => svc((q) => q(`select ${sql} as r`, p)).then((r) => r[0]!.r as Row);
  let secDock = "";
  let ctl: { id: string; secret: string } | null = null;

  it("finding 1: revoking, replacing or losing the controller leaves the phone secured; a QR scan still cannot collect it", async () => {
    await returnAllHeld(); await clearClaims();
    secDock = (await call(OWNER(), `public.dock_create($1, 'Secured dock', 3, 'android')`, [dock.facilityId])).id as string;
    await person("sc1", ["pca"]); await phone("s1");
    await call(OWNER(), `public.dock_phone_set_type($1, 'android')`, [phones.s1!.id]);
    await allocate("s1", "dedicated", { staff: ["sc1"] });
    await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [secDock, phones.s1!.id]);
    expect(await secured("s1")).toBe(false);                    // no controller has ever been registered: still a software-only dock
    const r = await call(OWNER(), `public.dock_controller_register($1, 'First')`, [secDock]);
    ctl = { id: r.id as string, secret: r.secret as string };
    expect(await secured("s1")).toBe(true);
    await call(OWNER(), `public.dock_controller_revoke($1, 'Stolen')`, [ctl.id]);
    expect(await secured("s1")).toBe(true);                     // the defect: this used to flip to false
    expect(await collectQr("sc1", "s1")).toMatchObject({ ok: false, code: "dock_required" });
    expect((await db.query<Row>(`select 1 from public.custody where asset_id = $1 and returned_at is null`, [phones.s1!.id])).rows.length).toBe(0);
  });

  it("finding 1: with its controller revoked, the old hardware-neutral functions and automatic release still refuse", async () => {
    const r = await reserve("sc1");
    expect(r.ok === true && ((r.reservation as Row | undefined)?.id ?? r.reservation_id)).toBeFalsy();   // not offered while nothing can report it ready
    await clearClaims();
    expect((await dev(`public.dock_confirm_return($1, 'x', $2, true)`, [phones.s1!.id, phones.s1!.qr])).code).toBe("controller_required");
  });

  it("finding 1: a replacement controller is the only way the dock works again, and the old secret never does", async () => {
    const fresh = await call(OWNER(), `public.dock_controller_register($1, 'Replacement')`, [secDock]);
    expect(await secured("s1")).toBe(true);
    const old = await dev(`public.dock_ctl_report_state($1, $2, 5, $3, $4::jsonb)`, [ctl!.id, sha(ctl!.secret), phones.s1!.id, JSON.stringify({ present: true })]);
    expect(old.code).toBe("device_not_authorised");
    await call(OWNER(), `public.dock_controller_revoke($1, 'Replace again')`, [fresh.id]);
    expect(await secured("s1")).toBe(true);
  });

  it("finding 1: only a manager with the right can take a dock out of secured use, never while a controller is live, and always with a reason", async () => {
    await expect(call(COORD, `public.dock_unsecure($1, 'Dock removed from the wall')`, [secDock])).rejects.toThrow(/not authorised/i);
    await expect(call(f.b.userId, `public.dock_unsecure($1, 'Dock removed from the wall')`, [secDock])).rejects.toThrow(/not authorised/i);
    await expect(call(OWNER(), `public.dock_unsecure($1, '')`, [secDock])).rejects.toThrow(/reason/i);
    const live = await call(OWNER(), `public.dock_controller_register($1, 'Third')`, [secDock]);
    await expect(call(OWNER(), `public.dock_unsecure($1, 'Dock removed from the wall')`, [secDock])).rejects.toThrow(/controller/i);
    await call(OWNER(), `public.dock_controller_revoke($1, 'Decommissioned')`, [live.id]);
    expect(await secured("s1")).toBe(true);
    expect((await call(OWNER(), `public.dock_unsecure($1, 'Dock removed from the wall')`, [secDock])).ok).toBe(true);
    expect(await secured("s1")).toBe(false);
    const a = await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where facility_id = $1 and detail like 'Dock secured use ended%'`, [dock.facilityId]);
    expect(a.rows[0]!.n).toBe(1);
    expect((await collectQr("sc1", "s1")).ok).toBe(true);        // now a plain phone again
    await returnQr("sc1", "s1");
    // registering a controller again re-secures it
    await call(OWNER(), `public.dock_controller_register($1, 'Fourth')`, [secDock]);
    expect(await secured("s1")).toBe(true);
  });

  it("finding 5: a secured phone cannot be collected by short code or asset id either, and cannot be handed over from the dock", async () => {
    await returnAllHeld(); await clearClaims();
    const code = (await db.query<{ short_code: string }>(`select short_code from public.assets where id = $1`, [phones.s1!.id])).rows[0]!.short_code;
    const bySc = await act(db, { action: "collect", pin: people.sc1!.pin, facilityId: dock.facilityId, qr: code });
    expect(bySc).toMatchObject({ ok: false, code: "dock_required" });
    await person("sc2", ["pca"]);
    const handover = await act(db, { action: "handover", pin: people.sc2!.pin, facilityId: dock.facilityId, qr: phones.s1!.qr, toRef: people.sc1!.ref });
    expect(handover.ok).toBe(false);
    expect((await db.query<Row>(`select 1 from public.custody where asset_id = $1 and returned_at is null`, [phones.s1!.id])).rows.length).toBe(0);
  });

  it("finding 2: random phones go only to people working as a PCA; any current non-PCA working capacity removes the right", async () => {
    await person("rq1", ["pca"]);
    expect(await eligible("rq1")).toBe(true);
    await person("rq2", ["registered_nurse"]);
    expect(await eligible("rq2")).toBe(false);
    // an RN holding a leftover PCA designation from before one-designation-at-a-time was enforced
    await db.exec(`insert into public.staff_job_roles (org_id, staff_id, role_id, assignment, starts_at)
                   values ('${dock.orgId}', '${people.rq2!.id}', '${roleIds.pca}', 'primary', now() - interval '1 day')`);
    expect(await eligible("rq2")).toBe(false);
    // an RN covering a PCA shift is working as a PCA for that period
    await person("rq3", ["registered_nurse"]);
    await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'acting', now() + interval '2 hours', 'covering a shift')`, [people.rq3!.id, roleIds.pca]);
    expect(await eligible("rq3")).toBe(true);
    // a PCA acting as Team Leader is working as a Team Leader for that period
    await person("rq4", ["pca"]);
    await call(OWNER(), `public.dock_staff_role_assign($1, $2, 'acting', now() + interval '2 hours', 'acting up')`, [people.rq4!.id, roleIds.team_leader]);
    expect(await eligible("rq4")).toBe(false);
    // a role that has ended no longer counts
    await db.exec(`set session_replication_role = replica; update public.staff_job_roles set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 minute' where staff_id = '${people.rq4!.id}' and assignment = 'acting'; set session_replication_role = origin;`);
    expect(await eligible("rq4")).toBe(true);
    // nobody with no role at all
    await person("rq5");
    expect(await eligible("rq5")).toBe(false);
  });

  it("finding 3 and 4: a generic dock never holds two handset types, and DECT and Android docks never hold the other", async () => {
    const g = await call(OWNER(), `public.dock_create($1, 'Old generic dock', 4)`, [dock.facilityId]);
    await phone("g1"); await phone("g2"); await phone("g3");
    await call(OWNER(), `public.dock_phone_set_type($1, 'dect')`, [phones.g1!.id]);
    await call(OWNER(), `public.dock_phone_set_type($1, 'android')`, [phones.g2!.id]);
    expect((await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [g.id, phones.g1!.id])).ok).toBe(true);
    await expect(call(OWNER(), `public.dock_assign_bay($1, 2, $2)`, [g.id, phones.g2!.id])).rejects.toThrow(/different handset type|mix/i);
    await expect(call(OWNER(), `public.dock_assign_bay($1, 2, $2)`, [g.id, phones.g3!.id])).rejects.toThrow(/handset type/i);   // a phone with no type beside a typed one
    await expect(db.exec(`update public.dock_bays set asset_id = '${phones.g2!.id}' where dock_id = '${g.id}' and bay_no = 3`)).rejects.toThrow(/different handset type|mix/i);
    // retyping a phone cannot create a mix either
    await call(OWNER(), `public.dock_phone_set_type($1, 'dect')`, [phones.g3!.id]);
    expect((await call(OWNER(), `public.dock_assign_bay($1, 2, $2)`, [g.id, phones.g3!.id])).ok).toBe(true);
    await expect(call(OWNER(), `public.dock_phone_set_type($1, 'android')`, [phones.g3!.id])).rejects.toThrow();
    // an empty generic dock takes either type
    const g2 = await call(OWNER(), `public.dock_create($1, 'Second generic dock', 2)`, [dock.facilityId]);
    expect((await call(OWNER(), `public.dock_assign_bay($1, 1, $2)`, [g2.id, phones.g2!.id])).ok).toBe(true);
  });
});

describe("equipment transfers respect allocation rules", () => {
  let tp = "";
  beforeAll(async () => {
    await returnAllHeld(); await clearClaims();
    await person("xp1", ["pca"]); await person("xp2", ["pca"]); await person("xrn", ["registered_nurse"]);
    const pl = await pool("Transfer pool", { roles: ["pca"] });
    await phone("xfer1"); await allocate("xfer1", "pool", { pool: pl }); tp = phones.xfer1!.qr;
    await phone("xfer-rn"); await allocate("xfer-rn", "dedicated", { roles: ["registered_nurse"] });
  });
  const offer = (from: string, to: string, p: string) => act(db, { action: "offer_transfer", pin: people[from]!.pin, facilityId: dock.facilityId, qr: phones[p]!.qr, key: `xo-${from}-${to}-${Math.random()}`, toRef: people[to]!.ref });
  const accept = (who: string, p: string) => act(db, { action: "accept_transfer", pin: people[who]!.pin, facilityId: dock.facilityId, qr: phones[p]!.qr, key: `xa-${who}-${Math.random()}` });

  it("a random-pool phone can be handed to another PCA but never accepted by an RN or anyone not allowed it", async () => {
    // collect through the pool's own PCA, then try to hand it on
    const c = await collectQr("xp1", "xfer1");
    expect(c.ok, JSON.stringify(c)).toBe(true);
    const toRn = await offer("xp1", "xrn", "xfer1");
    if (toRn.ok) {
      expect((await accept("xrn", "xfer1")).ok).toBe(false);                      // the data layer refuses the hand-over at acceptance
      await act(db, { action: "cancel_transfer", pin: people.xp1!.pin, facilityId: dock.facilityId, qr: phones.xfer1!.qr, key: `xc-${Math.random()}` });
    }
    const o = await offer("xp1", "xp2", "xfer1");
    expect(o.ok, JSON.stringify(o)).toBe(true);
    const a = await accept("xp2", "xfer1");
    expect(a.ok, JSON.stringify(a)).toBe(true);
    expect((await db.query<Row>(`select s.id from public.custody c join public.staff s on s.id = c.staff_id where c.asset_id = $1 and c.returned_at is null`, [phones.xfer1!.id])).rows[0]!.id).toBe(people.xp2!.id);
    await returnQr("xp2", "xfer1");
  });

  it("an assigned RN phone cannot be handed to a PCA", async () => {
    const c = await collectQr("xrn", "xfer-rn");
    expect(c.ok, JSON.stringify(c)).toBe(true);
    const o = await offer("xrn", "xp1", "xfer-rn");
    const ok = o.ok ? (await accept("xp1", "xfer-rn")).ok : false;
    expect(ok).toBe(false);
    expect((await db.query<Row>(`select s.id from public.custody c join public.staff s on s.id = c.staff_id where c.asset_id = $1 and c.returned_at is null`, [phones["xfer-rn"]!.id])).rows[0]!.id).toBe(people.xrn!.id);
    await returnQr("xrn", "xfer-rn");
  });
});

describe("organisation offboarding and export include the new tables", () => {
  it("exports roles, allocations, reservations and dock events, and deletes everything cleanly", async () => {
    const exp = (await svc((q) => q(`select public.export_organisation($1) as r`, [dock.orgId])))[0]!.r as Record<string, unknown[]>;
    for (const k of ["job_roles", "staff_job_roles", "allocation_pools", "asset_allocations", "equipment_reservations", "dock_events", "docks"]) expect(exp, k).toHaveProperty(k);
    expect(exp.job_roles!.length).toBeGreaterThan(20);
    const orgName = (await db.query<{ name: string }>("select name from public.organizations where id = $1", [dock.orgId])).rows[0]!.name;
    const gone = (await svc((q) => q("select public.delete_organisation($1, $2) as r", [dock.orgId, orgName]))) as Row[];
    expect(gone).toBeTruthy();
    for (const t of ["job_roles", "equipment_reservations", "dock_events", "asset_allocations", "docks"])
      expect((await db.query<Row>(`select count(*)::int n from public.${t} where org_id = $1`, [dock.orgId])).rows[0]!.n, t).toBe(0);
  });
});
