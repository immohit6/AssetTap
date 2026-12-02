import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let kiosk = "";
let startedAt = new Date();
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; kiosk = await makeKiosk(db, a, "6"); });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  startedAt = (await db.query<{ t: Date }>(`select clock_timestamp() as t`)).rows[0]!.t;
  await db.exec(`delete from public.pin_attempts`);
  await db.exec(`update public.transfers set status = 'cancelled', resolved_at = now(), resolved_by = 'system' where status = 'pending'`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null`);
  await db.exec(`update public.assets set status = 'available'`);
});

const alex = () => a.staff[0]!;
const sam = () => a.staff[1]!;
const phone = () => a.assets[0]!;
const qr = (who: Org["staff"][number], action: string, extra: Partial<Parameters<typeof act>[1]> = {}) =>
  act(db, { action, pin: who.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey(), ...extra });
const mgr = (fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>, org: Org = a) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const status = async () => (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status;
const events = async () => (await db.query<{ type: string; staff_id: string | null; actor_user_id: string | null; note: string | null }>(
  `select type, staff_id, actor_user_id, note from public.asset_events where asset_id = $1 and created_at >= $2 order by created_at, id`, [phone().id, startedAt])).rows;
const open = async () => (await db.query<{ n: number }>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [phone().id])).rows[0]!.n;

describe("marking an item missing", () => {
  it("while checked out: the holding closes, the history keeps who last held it, and the board says missing", async () => {
    await qr(alex(), "collect");
    await mgr((q) => q(`select public.mark_asset_missing($1, 'Not on the ward after handover')`, [phone().id]));
    expect(await status()).toBe("missing");
    expect(await open()).toBe(0);
    const ev = (await events()).filter((e) => e.type === "missing");
    expect(ev).toEqual([{ type: "missing", staff_id: alex().id, actor_user_id: a.userId, note: "Not on the ward after handover" }]);
    const board = (await mgr((q) => q(`select display_status, holder_name from public.asset_board where id = '${phone().id}'`))) as { display_status: string; holder_name: string | null }[];
    expect(board[0]).toEqual({ display_status: "missing", holder_name: null });
    const closed = await db.query<{ ok: boolean }>(`select returned_at >= checked_out_at as ok from public.custody where asset_id = $1 order by checked_out_at desc limit 1`, [phone().id]);
    expect(closed.rows[0]!.ok).toBe(true);
  });

  it("also works for an item nobody holds, and ends any waiting hand-over", async () => {
    await mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]));
    expect(await status()).toBe("missing");
    expect((await events())[0]).toMatchObject({ type: "missing", staff_id: null, note: "Marked missing" });
    await db.exec(`update public.assets set status = 'available'`);
    await qr(alex(), "collect");
    await qr(alex(), "offer_transfer", { toRef: sam().ref });
    await mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]));
    const t = await db.query<{ status: string }>(`select status from public.transfers where asset_id = $1 order by requested_at desc limit 1`, [phone().id]);
    expect(t.rows[0]!.status).toBe("cancelled");
    expect(await qr(sam(), "accept_transfer")).toMatchObject({ ok: false });
  });

  it("is refused for an item that is already missing or retired", async () => {
    await mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]));
    await expect(mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]))).rejects.toThrow(/already missing or retired/);
    await db.exec(`update public.assets set status = 'retired'`);
    await expect(mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]))).rejects.toThrow(/already missing or retired/);
  });
});

describe("what staff can do with a missing item", () => {
  beforeEach(async () => { await mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id])); });

  it("scanning the label says it is missing, and nothing can be collected, faulted or handed over", async () => {
    expect(await qr(alex(), "lookup")).toMatchObject({ ok: true, state: "missing" });
    for (const action of ["collect", "report_fault"]) expect(await qr(alex(), action), action).toMatchObject({ ok: false, code: "missing" });
    for (const action of ["return", "offer_transfer"]) expect(await qr(alex(), action, { toRef: sam().ref }), action).toMatchObject({ ok: false });
    expect(await status()).toBe("missing");
    expect(await open()).toBe(0);
  });

  it("it is not offered on the shared tablet", async () => {
    const list = await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk });
    expect(JSON.stringify(list.available)).not.toContain(phone().id);
    expect(await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk, assetId: phone().id, key: newKey() })).toMatchObject({ ok: false, code: "missing" });
  });
});

describe("recovering an item", () => {
  beforeEach(async () => { await mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id])); });

  it("found and fine: back in service, and staff can collect it again", async () => {
    await mgr((q) => q(`select public.recover_asset($1, 'ok', 'Behind the nurses station')`, [phone().id]));
    expect(await status()).toBe("available");
    expect((await events()).filter((e) => e.type === "recovered")).toEqual([{ type: "recovered", staff_id: null, actor_user_id: a.userId, note: "Behind the nurses station" }]);
    expect((await qr(alex(), "collect")).ok).toBe(true);
  });

  it("found damaged: goes to the faulty list until a manager clears it", async () => {
    await mgr((q) => q(`select public.recover_asset($1, 'damaged')`, [phone().id]));
    expect(await status()).toBe("faulty");
    expect(await qr(alex(), "collect")).toMatchObject({ ok: false, code: "faulty" });
    await mgr((q) => q(`select public.manager_asset_action($1, 'resolve_fault')`, [phone().id]));
    expect(await status()).toBe("available");
  });

  it("only a missing item can be recovered, with a valid condition", async () => {
    await expect(mgr((q) => q(`select public.recover_asset($1, 'whatever')`, [phone().id]))).rejects.toThrow(/Choose the condition/);
    await mgr((q) => q(`select public.recover_asset($1, 'ok')`, [phone().id]));
    await expect(mgr((q) => q(`select public.recover_asset($1, 'ok')`, [phone().id]))).rejects.toThrow(/not marked missing/);
  });
});

describe("permissions", () => {
  it("only people who manage assets in this organisation, and never service_role or anon", async () => {
    await expect(mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]), f.b)).rejects.toThrow(/Not authorised/);
    await mgr((q) => q(`select public.mark_asset_missing($1)`, [phone().id]));
    await expect(mgr((q) => q(`select public.recover_asset($1, 'ok')`, [phone().id]), f.b)).rejects.toThrow(/Not authorised/);
    expect(await status()).toBe("missing");
    for (const sig of ["public.mark_asset_missing(uuid,text)", "public.recover_asset(uuid,text,text)"]) {
      for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
        const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, sig]);
        expect(r.rows[0]!.ok, `${role} ${sig}`).toBe(ok);
      }
    }
  });
});
