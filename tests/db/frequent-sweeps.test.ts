/** Audit fix (30 Dec 2026): the alert sweeps run every 15 minutes in the database, not once a day. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });

const sweep = async (iso: string) => (await db.query<{ r: Record<string, unknown> }>(`select public.run_frequent_sweeps($1::timestamptz) as r`, [iso])).rows[0]!.r;

describe("run_frequent_sweeps", () => {
  it("runs every sweep and reports each one, with no errors on a normal database", async () => {
    const r = await sweep("2026-12-30T05:00:00Z");
    expect(Object.keys(r).sort()).toEqual(["auto_flag_missing", "dock_sweep", "handover_sweep", "sweep_alerts", "sweep_jobs"]);
    for (const [k, v] of Object.entries(r)) expect(JSON.stringify(v), k).not.toContain("error");
  });

  it("queues an overdue alert within the quarter hour, and only once however often it runs", async () => {
    const a = f.a;
    await db.query(`update public.facilities set alerts_enabled = true, grace_minutes = 10 where id = $1`, [a.facilityId]);
    await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, key: newKey() });
    await db.query(`update public.custody set checked_out_at = '2026-12-30T01:00:00Z', due_at = '2026-12-30T04:00:00Z' where asset_id = $1 and returned_at is null`, [a.assets[0]!.id]);
    const count = async () => Number((await db.query<{ n: string }>(`select count(*) as n from public.notification_outbox where kind like 'overdue%'`)).rows[0]!.n);
    await sweep("2026-12-30T04:05:00Z");
    expect(await count()).toBe(0);                     // still inside the grace minutes
    await sweep("2026-12-30T04:15:00Z");
    const first = await count();
    expect(first).toBeGreaterThan(0);                  // 15 minutes after due, not the next morning
    await sweep("2026-12-30T04:30:00Z");
    await sweep("2026-12-30T04:45:00Z");
    expect(await count()).toBe(first);                 // repeating never sends a second copy
  });

  it("cannot be called by visitors, managers or the app's service role (only the database scheduler runs it)", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? f.a.userId : null, (tx) => tx.query(`select public.run_frequent_sweeps()`)), role).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, role === "authenticated" ? f.a.userId : null, (tx) => tx.query(`select public.request_send_job()`)), role).rejects.toThrow(/permission denied/);
    }
  });

  it("asks for no e-mail run where pg_net and the Vault secrets are not set up", async () => {
    expect((await db.query<{ r: string }>(`select public.request_send_job() as r`)).rows[0]!.r).toBe("not_available");
  });
});
