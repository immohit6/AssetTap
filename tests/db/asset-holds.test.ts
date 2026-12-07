/**
 * Stage 6 part 1 (migration 20270106000100): quarantine and approved return to service. Real migrations on PGlite.
 * Placing a hold, the one choke point that keeps a held item out of service, the approval rules (note, evidence, second person for safety),
 * returns that still work, append-only records and tenant isolation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
type Row = Record<string, unknown>;
const FM1 = "eeeeeeee-0000-4000-8000-0000000000f1";
const FM2 = "eeeeeeee-0000-4000-8000-0000000000f2";
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000e1";
const mgr = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const phone = () => a.assets[0]!;
const alex = () => a.staff[0]!;
const status = async (id = phone().id) => (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [id])).rows[0]!.status;
const events = async (type: string) => (await db.query<Row>(`select note from public.asset_events where asset_id = $1 and type = $2 order by created_at, id`, [phone().id, type])).rows;
const place = (user: string, sev = "minor", reason = "Cracked screen", job = true, asset = phone().id) =>
  mgr(user, async (q) => (await q(`select public.place_asset_hold($1, $2, $3, $4) as id`, [asset, sev, reason, job]))[0]!.id as string);
const release = (user: string, hold: string, note = "Screen replaced and tested") => mgr(user, (q) => q(`select public.release_asset_hold($1, $2)`, [hold, note]));
const openHold = async () => (await db.query<{ id: string }>(`select id from public.asset_holds where asset_id = $1 and status = 'open'`, [phone().id])).rows[0]?.id;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  for (const [id, role] of [[FM1, "facility_manager"], [FM2, "facility_manager"], [VIEWER, "viewer"]] as const) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${role}-${id.slice(-2)}@example.test`]);
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [id, a.orgId, role]);
    if (role === "facility_manager") await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [id, a.orgId, a.facilityId]);
  }
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts;
    alter table public.asset_holds disable trigger asset_holds_guard; alter table public.asset_holds disable trigger asset_holds_no_truncate;
    delete from public.asset_holds;
    alter table public.asset_holds enable trigger asset_holds_guard; alter table public.asset_holds enable trigger asset_holds_no_truncate;
    update public.jobs set status = 'cancelled' where status in ('open', 'received');
    update public.assets set status = 'available' where status in ('faulty');`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null; update public.assets set status = 'available'`);
});

describe("placing a hold", () => {
  it("holds an available item as faulty, writes history and audit, and raises an urgent repair job for a safety hold", async () => {
    const id = await place(FM1, "safety", "Battery swelling");
    expect(await status()).toBe("faulty");
    expect((await db.query<Row>(`select severity, status, placed_by from public.asset_holds where id = $1`, [id])).rows[0]).toMatchObject({ severity: "safety", status: "open", placed_by: FM1 });
    expect((await events("quarantined"))[0]!.note).toContain("Safety quarantine: Battery swelling");
    expect((await db.query(`select 1 from public.audit_log where subject_id = $1 and action = 'asset_hold_placed'`, [phone().id])).rows).toHaveLength(1);
    expect((await db.query<Row>(`select priority, kind, status from public.jobs where asset_id = $1 and status = 'open'`, [phone().id])).rows[0]).toMatchObject({ priority: "urgent", kind: "repair" });
  });
  it("does not raise a second job when one is open, or any job when asked not to", async () => {
    await place(FM1, "minor", "Scuffed", false);
    expect((await db.query(`select 1 from public.jobs where asset_id = $1 and status = 'open'`, [phone().id])).rows).toHaveLength(0);
  });
  it("rejects bad input, a second hold, retired items, viewers, other organisations and signed-out callers", async () => {
    await expect(place(FM1, "bad")).rejects.toThrow(/minor, major or safety/);
    await expect(place(FM1, "minor", "xx")).rejects.toThrow(/3 to 200/);
    await place(FM1);
    await expect(place(FM1)).rejects.toThrow(/already in quarantine/);
    await expect(place(VIEWER, "minor", "Viewer try", true, a.assets[1]!.id)).rejects.toThrow(/not authori[sz]ed|permission/i);
    await expect(place(b.userId, "minor", "Other org", true, a.assets[1]!.id)).rejects.toThrow(/not authori[sz]ed|permission/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.place_asset_hold($1, 'minor', 'abc', true)`, [a.assets[1]!.id]))).rejects.toThrow(/permission denied/i);
    await db.query(`update public.assets set status = 'retired' where id = $1`, [a.assets[2]!.id]);
    await expect(place(FM1, "minor", "Retired one", true, a.assets[2]!.id)).rejects.toThrow(/Retired/);
  });
});

describe("a held item stays out of service", () => {
  it("staff cannot collect it", async () => {
    await place(FM1);
    const r = await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(r.ok).toBe(false);
    expect(await status()).toBe("faulty");
  });
  it("an item that is out when held is accepted back, and then stays held (returns always work)", async () => {
    expect((await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr })).ok).toBe(true);
    await place(FM1, "major", "Water damage");
    expect(await status()).toBe("checked_out");
    const r = await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(r.ok).toBe(true);
    expect(await status()).toBe("faulty");
    expect((await events("quarantined")).map((e) => e.note).join("|")).toContain("Held in quarantine after it was returned");
  });
  it("marking the fault resolved, or finishing the repair job, does not put it back; history says so", async () => {
    await place(FM1, "major", "Won't charge");
    await mgr(a.userId, (q) => q(`select public.manager_asset_action($1, 'resolve_fault', 'tried')`, [phone().id]));
    expect(await status()).toBe("faulty");
    const job = await mgr(a.userId, async (q) => (await q(`select public.create_job($1, 'repair', 'Fix it', null, 'normal', null) as id`, [phone().id]))[0]!.id as string);
    await mgr(a.userId, (q) => q(`select public.complete_job($1, 'Replaced battery', 'pass')`, [job]));
    expect(await status()).toBe("faulty");
    expect((await events("quarantined")).map((e) => e.note).join("|")).toContain("Still in quarantine");
  });
});

describe("approving return to service", () => {
  it("a minor hold needs only a real note; the item is available again and collectable", async () => {
    const id = await place(FM1, "minor", "Scuffed");
    await expect(release(FM1, id, "ok")).rejects.toThrow(/10 to 200/);
    await release(FM1, id);
    expect(await status()).toBe("available");
    expect((await db.query<Row>(`select status, release_evidence, released_by from public.asset_holds where id = $1`, [id])).rows[0]).toMatchObject({ status: "released", release_evidence: "manager_note", released_by: FM1 });
    expect((await events("returned_to_service"))[0]!.note).toContain("Screen replaced and tested");
    expect((await db.query(`select 1 from public.audit_log where subject_id = $1 and action = 'asset_hold_released'`, [phone().id])).rows).toHaveLength(1);
    await expect(release(FM1, id)).rejects.toThrow(/already been released/);
    expect((await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr })).ok).toBe(true);
  });
  it("a major hold needs a finished repair job or a passing inspection since it began", async () => {
    const id = await place(FM1, "major", "Won't charge");
    await expect(release(FM1, id)).rejects.toThrow(/repair job or record a passing inspection/);
    const job = (await db.query<{ id: string }>(`select id from public.jobs where asset_id = $1 and status = 'open'`, [phone().id])).rows[0]!.id;
    await mgr(a.userId, (q) => q(`select public.complete_job($1, 'Replaced battery', 'pass')`, [job]));
    await release(FM1, id);
    expect((await db.query<Row>(`select release_evidence from public.asset_holds where id = $1`, [id])).rows[0]).toMatchObject({ release_evidence: "repair_job" });
    expect(await status()).toBe("available");
  });
  it("marking the fault resolved does not count as a repair (it closes the job without any work)", async () => {
    const id = await place(FM1, "major", "Won't charge");
    await mgr(a.userId, (q) => q(`select public.manager_asset_action($1, 'resolve_fault', 'just clearing it')`, [phone().id]));
    await expect(release(FM1, id)).rejects.toThrow(/repair job or record a passing inspection/);
  });
  it("a passing inspection after the hold counts, but one from before does not", async () => {
    const plan = (await mgr(a.userId, async (q) => (await q(`select public.create_maintenance_plan($1, 'Daily', 1, '[]'::jsonb, false, null) as id`, [phone().id]))[0]!.id)) as string;
    await mgr(a.userId, (q) => q(`select public.record_inspection($1, 'pass')`, [plan]));
    const id = await place(FM1, "major", "Won't charge", false);
    await expect(release(FM1, id)).rejects.toThrow(/repair job or record a passing inspection/);
    await db.query(`update public.maintenance_plans set next_due_at = now() where id = $1`, [plan]);
    await mgr(a.userId, (q) => q(`select public.record_inspection($1, 'pass')`, [plan]));
    await release(FM1, id);
    expect((await db.query<Row>(`select release_evidence from public.asset_holds where id = $1`, [id])).rows[0]).toMatchObject({ release_evidence: "inspection" });
  });
  it("a safety hold cannot be approved by the manager who placed it, but another manager or an owner can", async () => {
    const id = await place(FM1, "safety", "Overheating", false);
    const job = await mgr(a.userId, async (q) => (await q(`select public.create_job($1, 'repair', 'Fix', null, 'urgent', null) as id`, [phone().id]))[0]!.id as string);
    await mgr(a.userId, (q) => q(`select public.complete_job($1, 'Fixed it properly', 'pass')`, [job]));
    await expect(release(FM1, id)).rejects.toThrow(/different manager/);
    await release(FM2, id, "Checked by a second manager");
    expect(await status()).toBe("available");
  });
  it("an owner may approve a safety hold they placed themselves", async () => {
    const id = await place(a.userId, "safety", "Overheating", true);
    const job = (await db.query<{ id: string }>(`select id from public.jobs where asset_id = $1 and status = 'open'`, [phone().id])).rows[0]!.id;
    await mgr(a.userId, (q) => q(`select public.complete_job($1, 'Replaced', 'pass')`, [job]));
    await release(a.userId, id, "Owner checked it personally");
    expect(await status()).toBe("available");
  });
  it("viewers, other organisations and signed-out callers cannot approve", async () => {
    const id = await place(FM1);
    await expect(release(VIEWER, id)).rejects.toThrow(/not authori[sz]ed|permission/i);
    await expect(release(b.userId, id)).rejects.toThrow(/not authori[sz]ed|permission/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.release_asset_hold($1, 'long enough note')`, [id]))).rejects.toThrow(/permission denied/i);
    expect(await status()).toBe("faulty");
  });
});

describe("records", () => {
  it("holds cannot be edited, deleted or written directly; managers of other organisations see none", async () => {
    const id = await place(FM1);
    await expect(db.query(`delete from public.asset_holds`)).rejects.toThrow(/append-only/i);
    await expect(db.query(`truncate public.asset_holds`)).rejects.toThrow(/append-only|cannot truncate/i);
    await expect(db.query(`update public.asset_holds set reason = 'changed' where id = $1`, [id])).rejects.toThrow(/append-only/i);
    await expect(db.query(`update public.asset_holds set status = 'released' where id = $1`, [id])).rejects.toThrow(/check|violates/i);
    for (const role of ["authenticated", "service_role"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`update public.asset_holds set status = 'released'`))).rejects.toThrow(/permission denied/i);
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`delete from public.asset_holds`))).rejects.toThrow(/permission denied/i);
    }
    expect(await mgr(a.userId, (q) => q(`select id from public.asset_holds`))).toHaveLength(1);
    expect(await mgr(b.userId, (q) => q(`select id from public.asset_holds`))).toHaveLength(0);
    expect(await openHold()).toBe(id);
  });
});
