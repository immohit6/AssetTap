/**
 * Wave A / M1.3: database integrity patch. Each block names the audit finding it proves (see
 * docs/RELEASE_READINESS.md). Written before the migration so each test is seen failing first.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, seedSql, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

const alex = () => a.staff[0]!;
const phone = () => a.assets[0]!;
const radio = () => a.assets[1]!;
const reset = async () => {
  await db.exec(`delete from public.pin_attempts`);
  await db.exec(`update public.custody set returned_at = greatest(now(), checked_out_at) where returned_at is null`);
  await db.exec(`update public.assets set status = 'available' where status in ('checked_out')`);
};
const count = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(sql, p)).rows[0]!.n;
const doAct = (action: string, asset: Org["assets"][number], key = newKey(), pin = alex().pin) =>
  act(db, { action, pin, facilityId: a.facilityId, qr: asset.qr, key, source: `src:${Math.random()}` });

describe("S-5: an idempotency key replays only the SAME action on the SAME asset", () => {
  it("reusing a collect key for a return is refused, not answered with the old 'collected' result", async () => {
    await reset();
    const key = newKey();
    expect((await doAct("collect", phone(), key)).ok).toBe(true);
    const wrong = await doAct("return", phone(), key);
    expect(wrong).toMatchObject({ ok: false, code: "idempotency_conflict" });
    const status = (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status;
    expect(status).toBe("checked_out");
    expect(await count(`select count(*)::int n from public.asset_events where asset_id = $1 and type = 'returned' and created_at > now() - interval '1 minute'`, [phone().id])).toBe(0);
  });

  it("a true retry (same key, same action, same asset) still replays the original response", async () => {
    await reset();
    const key = newKey();
    const first = await doAct("collect", radio(), key);
    const retry = await doAct("collect", radio(), key);
    expect(first.ok).toBe(true);
    expect(retry).toEqual(first);
  });

  it("the same key on a different asset is refused", async () => {
    await reset();
    const key = newKey();
    expect((await doAct("collect", phone(), key)).ok).toBe(true);
    expect(await doAct("collect", a.assets[2]!, key)).toMatchObject({ ok: false, code: "idempotency_conflict" });
  });
});

describe("S-6: timestamps stay in order even when a lock wait delays the transaction", () => {
  it("returning an item whose checkout time is slightly in the future succeeds with returned_at >= checked_out_at", async () => {
    await reset();
    expect((await doAct("collect", phone())).ok).toBe(true);
    // simulate a collect that was serialised after a return that started earlier
    await db.query(`update public.custody set checked_out_at = now() + interval '30 seconds' where asset_id = $1 and returned_at is null`, [phone().id]);
    const r = await doAct("return", phone());
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const row = (await db.query<{ ok: boolean }>(
      `select returned_at >= checked_out_at as ok from public.custody where asset_id = $1 order by checked_out_at desc limit 1`, [phone().id])).rows[0]!;
    expect(row.ok).toBe(true);
  });
});

describe("S-12: org_id can never disagree with the facility (defence in depth)", () => {
  it("custody, asset_events and audit_log reject a row whose org_id does not own the facility", async () => {
    await expect(db.query(
      `insert into public.custody (org_id, facility_id, asset_id, staff_id) values ($1, $2, $3, $4)`,
      [f.b.orgId, a.facilityId, a.assets[2]!.id, a.staff[1]!.id])).rejects.toThrow(/foreign key|violates/i);
    await expect(db.query(
      `insert into public.asset_events (org_id, facility_id, asset_id, type) values ($1, $2, $3, 'created')`,
      [f.b.orgId, a.facilityId, a.assets[2]!.id])).rejects.toThrow(/foreign key|violates/i);
    await expect(db.query(
      `insert into public.audit_log (org_id, facility_id, actor_user_id, action) values ($1, $2, $3, 'kiosk_created')`,
      [f.b.orgId, a.facilityId, a.userId])).rejects.toThrow(/foreign key|violates/i);
  });
});

describe("S-7: manager functions authorise BEFORE taking a row lock", () => {
  it.each(["update_asset", "manager_asset_action", "reissue_kiosk_enrolment", "revoke_kiosk"])("%s", async (name) => {
    const def = (await db.query<{ d: string }>(
      `select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = $1`, [name])).rows[0]!.d.toLowerCase();
    const auth = def.indexOf("_require_permission");
    const lock = def.indexOf("for update");
    expect(auth, "authorisation call present").toBeGreaterThan(-1);
    expect(lock, "row lock present").toBeGreaterThan(-1);
    expect(auth, "authorisation must come before the first row lock").toBeLessThan(lock);
  });

  it("a foreign manager still gets the same 'Not authorised' error", async () => {
    await expect(withRole(db, "authenticated", f.b.userId, (tx) =>
      tx.query(`select public.update_asset($1, 'x', 'y')`, [a.assets[0]!.id]))).rejects.toThrow(/Not authorised/);
  });
});

describe("S-8: kiosk functions validate hash format; a bad call never burns an enrolment link", () => {
  const HEX = (c: string) => c.repeat(64);
  it("create_kiosk rejects a malformed enrolment hash", async () => {
    await expect(withRole(db, "authenticated", a.userId, (tx) =>
      tx.query(`select public.create_kiosk($1, 'Bad', $2)`, [a.facilityId, "not-a-hash"]))).rejects.toThrow(/invalid/i);
  });
  it("enrol_kiosk with a bad device hash fails cleanly and the link stays usable", async () => {
    const enrol = HEX("a");
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.create_kiosk($1, 'Hall', $2)`, [a.facilityId, enrol]));
    const svc = (device: string | null) => withRole(db, "service_role", null, async (tx) =>
      (await tx.query<{ r: { ok: boolean; code?: string } }>(`select public.enrol_kiosk($1, $2) as r`, [enrol, device])).rows[0]!.r);
    expect(await svc(null)).toMatchObject({ ok: false, code: "enrol_invalid" });
    expect(await svc("short")).toMatchObject({ ok: false, code: "enrol_invalid" });
    expect(await svc(HEX("b"))).toMatchObject({ ok: true });
  });
  it("kiosk_by_device rejects garbage without touching the table", async () => {
    const r = await withRole(db, "service_role", null, async (tx) =>
      (await tx.query<{ r: { ok: boolean; code?: string } }>(`select public.kiosk_by_device($1) as r`, ["zzz"])).rows[0]!.r);
    expect(r).toMatchObject({ ok: false, code: "kiosk_invalid" });
  });
});

describe("public_asset_info does not resolve retired labels", () => {
  it("a retired item's label reads as no longer valid", async () => {
    const x = (await withRole(db, "authenticated", a.userId, async (tx) =>
      (await tx.query<{ r: { id: string } }>(`select public.create_asset($1, 'To retire', 'Test') as r`, [a.facilityId])).rows[0]!.r));
    const token = (await db.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [x.id])).rows[0]!.qr_token;
    const info = () => withRole(db, "service_role", null, async (tx) =>
      (await tx.query<{ r: { ok: boolean; code?: string; asset_name?: string; message?: string } }>(`select public.public_asset_info($1) as r`, [token])).rows[0]!.r);
    expect(await info()).toMatchObject({ ok: true, asset_name: "To retire" });
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.manager_asset_action($1, 'retire')`, [x.id]));
    const after = await info();
    expect(after).toMatchObject({ ok: false, code: "label_invalid" });
    expect(after.asset_name).toBeUndefined();
  });
});

describe("T-10: every foreign key has a covering index", () => {
  it("no foreign key in the public schema is left unindexed", async () => {
    const r = await db.query<{ tbl: string; con: string }>(`
      select c.conrelid::regclass::text as tbl, c.conname as con
      from pg_constraint c
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace
        and not exists (
          select 1 from pg_index i
          where i.indrelid = c.conrelid
            and (select array_agg(k order by k) from (select (i.indkey::int2[])[g] k from generate_series(0, cardinality(c.conkey) - 1) g) s)
              = (select array_agg(k order by k) from unnest(c.conkey) k))`);
    expect(r.rows, "foreign keys without a covering index").toEqual([]);
  });
});

describe("S-9: seed.sql refuses to run unless explicitly allowed, and never on a database with real data", () => {
  it("fails without the opt-in setting", async () => {
    const d = await createDb();
    await expect(d.exec(seedSql())).rejects.toThrow(/seed|refus|allow/i);
    await d.close();
  });
  it("runs with the opt-in setting on an empty database", async () => {
    const d = await createDb();
    await d.exec(`set assettap.allow_seed = 'yes'`);
    await d.exec(seedSql());
    expect(await d.query<{ n: number }>(`select count(*)::int n from public.organizations`).then((r) => r.rows[0]!.n)).toBe(1);
    await d.close();
  });
  it("fails even with the opt-in if any non-demo organisation already exists", async () => {
    const d = await createDb();
    await d.query(`insert into public.organizations (name) values ('A real customer')`);
    await d.exec(`set assettap.allow_seed = 'yes'`);
    await expect(d.exec(seedSql())).rejects.toThrow(/seed|refus|real/i);
    await d.close();
  });
});

describe("regression: the patch keeps normal behaviour", () => {
  it("collect, return and replay still work end to end", async () => {
    await reset();
    const key = newKey();
    const c = await doAct("collect", phone(), key);
    expect(c.ok).toBe(true);
    expect(await doAct("collect", phone(), key)).toEqual(c);
    expect((await doAct("return", phone())).ok).toBe(true);
  });
});
