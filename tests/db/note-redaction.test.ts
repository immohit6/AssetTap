import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000d4";
const PHRASE = "Note removed for privacy";
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, a.orgId, a.facilityId]);
});
afterAll(async () => { await db.close(); });

const as = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const faultEvent = async (asset: Org["assets"][number], note: string) => {
  const who = a.staff[0]!;
  const r = await act(db, { action: "report_fault", pin: who.pin, facilityId: a.facilityId, qr: asset.qr, note });
  expect(r.ok).toBe(true);
  return (await db.query<{ id: string }>(`select id from public.asset_events where asset_id = $1 and type = 'fault_reported' order by created_at desc limit 1`, [asset.id])).rows[0]!.id;
};
const ev = async (id: string) => (await db.query<Record<string, unknown>>(`select * from public.asset_events where id = $1`, [id])).rows[0]!;

describe("removing a history note", () => {
  it("replaces only the note text; who, what, when and the event type stay exactly as they were", async () => {
    const id = await faultEvent(a.assets[1]!, "Resident Jane Doe dropped it");
    const before = await ev(id);
    await as(a.userId, (q) => q(`select public.redact_event_note($1)`, [id]));
    const after = await ev(id);
    expect(after.note).toBe(PHRASE);
    expect({ ...after, note: null }).toEqual({ ...before, note: null });
    const log = (await db.query<{ detail: string; actor_email: string | null }>(`select detail, actor_email from public.audit_log where action = 'note_redacted' order by id desc limit 1`)).rows[0]!;
    expect(log.detail).toBe("A history note was removed");
    expect(JSON.stringify(log)).not.toContain("Jane");
  });
  it("refuses a second removal and a missing note", async () => {
    const id = (await db.query<{ id: string }>(`select id from public.asset_events where note = $1 limit 1`, [PHRASE])).rows[0]!.id;
    await expect(as(a.userId, (q) => q(`select public.redact_event_note($1)`, [id]))).rejects.toThrow(/no note to remove/);
    const created = (await db.query<{ id: string }>(`select id from public.asset_events where asset_id = $1 and note is null limit 1`, [a.assets[0]!.id])).rows[0];
    if (created) await expect(as(a.userId, (q) => q(`select public.redact_event_note($1)`, [created.id]))).rejects.toThrow(/no note to remove/);
  });
  it("is refused for a viewer, another organisation's owner, staff, anon and unknown ids", async () => {
    const id = await faultEvent(a.assets[2]!, "Another note");
    await expect(as(VIEWER, (q) => q(`select public.redact_event_note($1)`, [id]))).rejects.toThrow(/Not authorised/);
    await expect(as(b.userId, (q) => q(`select public.redact_event_note($1)`, [id]))).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.redact_event_note($1)`, [id]))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.redact_event_note($1)`, [id]))).rejects.toThrow(/permission denied/i);
    await expect(as(a.userId, (q) => q(`select public.redact_event_note('00000000-0000-4000-8000-000000000000')`))).rejects.toThrow(/Not authorised/);
    expect((await ev(id)).note).toBe("Another note");
  });
});

describe("the history is still append-only for everything else", () => {
  it("cannot edit a note directly, or set it to anything but the fixed phrase, even with the switch on", async () => {
    const id = (await db.query<{ id: string }>(`select id from public.asset_events where note = 'Another note' limit 1`)).rows[0]!.id;
    await expect(db.query(`update public.asset_events set note = 'x' where id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(db.transaction(async (tx) => {
      await tx.query(`select set_config('assettap.note_redact', 'on', true)`);
      await tx.query(`update public.asset_events set note = 'something else' where id = $1`, [id]);
    })).rejects.toThrow(/append-only/);
    await expect(db.transaction(async (tx) => {
      await tx.query(`select set_config('assettap.note_redact', 'on', true)`);
      await tx.query(`update public.asset_events set type = 'returned', note = $2 where id = $1`, [id, PHRASE]);
    })).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.asset_events where id = $1`, [id])).rejects.toThrow(/append-only/);
    expect((await ev(id)).note).toBe("Another note");
  });
});

describe("removing an inspection note", () => {
  it("clears the record and the copy in the failed-inspection history, and nothing else", async () => {
    const asset = a.assets[0]!;
    const planId = (await as(a.userId, (q) => q(`select public.create_maintenance_plan($1, 'Battery check', 30, '["Battery"]'::jsonb, false, null) as id`, [asset.id])))[0]!.id as string;
    await as(a.userId, (q) => q(`select public.record_inspection($1, 'fail', '[false]'::jsonb, 'Resident John Smith was upset')`, [planId]));
    const rec = (await db.query<{ id: string; done_at: Date; result: string }>(`select id, done_at, result from public.maintenance_records where plan_id = $1`, [planId])).rows[0]!;
    const copyBefore = (await db.query<{ note: string }>(`select note from public.asset_events where asset_id = $1 and type = 'inspection_failed'`, [asset.id])).rows;
    expect(copyBefore[0]!.note).toContain("John Smith");
    await as(a.userId, (q) => q(`select public.redact_inspection_note($1)`, [rec.id]));
    const after = (await db.query<{ note: string; result: string; done_at: Date }>(`select note, result, done_at from public.maintenance_records where id = $1`, [rec.id])).rows[0]!;
    expect(after).toEqual({ note: PHRASE, result: "fail", done_at: rec.done_at });
    const copyAfter = (await db.query<{ note: string }>(`select note from public.asset_events where asset_id = $1 and type = 'inspection_failed'`, [asset.id])).rows;
    expect(copyAfter.map((r) => r.note)).toEqual([PHRASE]);
    const faultNote = (await db.query<{ note: string }>(`select note from public.asset_events where asset_id = $1 and type = 'fault_reported' order by created_at desc limit 1`, [asset.id])).rows[0]!.note;
    expect(faultNote).not.toContain("John");
    await expect(as(a.userId, (q) => q(`select public.redact_inspection_note($1)`, [rec.id]))).rejects.toThrow(/no note to remove/);
    await expect(as(VIEWER, (q) => q(`select public.redact_inspection_note($1)`, [rec.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(b.userId, (q) => q(`select public.redact_inspection_note($1)`, [rec.id]))).rejects.toThrow(/Not authorised/);
    await expect(db.query(`update public.maintenance_records set note = 'x' where id = $1`, [rec.id])).rejects.toThrow(/append-only/);
  });
});
