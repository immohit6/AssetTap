import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null`);
  await db.exec(`update public.assets set status = 'available'`);
});

const collect = (src = "src:test") =>
  act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, source: src, key: newKey() });
const failures = (n: number, hoursAgo: number, facilityId = a.facilityId) =>
  db.query(
    `insert into public.pin_attempts (facility_id, source_key, success, created_at)
     select $1, 'src:spread-' || g || '-' || $3::text, false, now() - ($2::numeric * interval '1 hour')
     from generate_series(1, $4::int) g`, [facilityId, hoursAgo, String(Math.random()), n]);
const mgr = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>, org: Org = a) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));

describe("daily facility ceiling on wrong PINs", () => {
  it("99 slow wrong PINs over the day are tolerated; the 100th locks PIN entry even for a correct PIN", async () => {
    await failures(99, 3);
    expect((await collect("src:fine-1")).ok).toBe(true);
    await db.exec(`update public.custody set returned_at = now() where returned_at is null; update public.assets set status='available'`);
    await failures(1, 3);
    expect(await collect("src:fine-2")).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("failures older than 24 hours do not count", async () => {
    await failures(150, 25);
    expect((await collect()).ok).toBe(true);
  });

  it("is per facility: Org B is unaffected by pressure on Org A", async () => {
    await failures(120, 2);
    expect(await collect()).toMatchObject({ code: "rate_limited" });
    const b = f.b;
    expect((await act(db, { action: "collect", pin: b.staff[0]!.pin, facilityId: b.facilityId, qr: b.assets[2]!.qr })).ok).toBe(true);
  });
});

describe("manager visibility and unlock", () => {
  it("facility_pin_status reports pressure and the locked state", async () => {
    await failures(3, 0.01);
    await failures(10, 5);
    const s = await mgr(async (q) => (await q(`select public.facility_pin_status($1) as s`, [a.facilityId]))[0]!.s);
    expect(s).toEqual({ failed_15m: 3, failed_24h: 13, locked: false });
    await failures(100, 2);
    const locked = await mgr(async (q) => (await q(`select public.facility_pin_status($1) as s`, [a.facilityId]))[0]!.s);
    expect(locked).toMatchObject({ locked: true });
  });

  it("clear_pin_lockout restores access, keeps the evidence and writes an audit entry", async () => {
    await failures(120, 2);
    expect(await collect()).toMatchObject({ code: "rate_limited" });
    await mgr((q) => q(`select public.clear_pin_lockout($1)`, [a.facilityId]));
    expect((await collect()).ok).toBe(true);
    const rows = await db.query<{ n: number; cleared: number }>(
      `select count(*)::int n, count(cleared_at)::int cleared from public.pin_attempts where facility_id = $1 and not success`, [a.facilityId]);
    expect(rows.rows[0]).toEqual({ n: 120, cleared: 120 });
    const audit = await db.query<{ action: string; detail: string }>(
      `select action, detail from public.audit_log where action = 'pin_lockout_cleared' order by created_at desc limit 1`);
    expect(audit.rows[0]).toEqual({ action: "pin_lockout_cleared", detail: "120 failed attempts cleared" });
  });

  it("another organisation's manager can neither see nor clear this facility's lockout", async () => {
    await failures(120, 2);
    await expect(mgr((q) => q(`select public.facility_pin_status($1)`, [a.facilityId]), f.b)).rejects.toThrow(/Not authorised/);
    await expect(mgr((q) => q(`select public.clear_pin_lockout($1)`, [a.facilityId]), f.b)).rejects.toThrow(/Not authorised/);
    expect(await collect()).toMatchObject({ code: "rate_limited" });
  });

  it("anonymous users and staff-action callers cannot call them", async () => {
    for (const sig of ["public.facility_pin_status(uuid)", "public.clear_pin_lockout(uuid)"]) {
      for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
        const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, sig]);
        expect(r.rows[0]!.ok, `${role} ${sig}`).toBe(ok);
      }
    }
  });
});

describe("pin_attempts retention", () => {
  it("old attempts are eventually purged by normal traffic; recent ones are kept", async () => {
    await db.query(`insert into public.pin_attempts (facility_id, source_key, success, created_at)
                    select $1, 'src:old', false, now() - interval '40 days' from generate_series(1, 5)`, [a.facilityId]);
    await failures(2, 1);
    await db.exec(`select setseed(0.42)`); // random() becomes deterministic for this session
    let purged = false;
    for (let i = 0; i < 1500 && !purged; i++) {
      await act(db, { pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, source: `src:traffic-${i % 3}` });
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.pin_attempts where source_key = 'src:old'`);
      purged = r.rows[0]!.n === 0;
    }
    expect(purged).toBe(true);
    const kept = await db.query<{ n: number }>(`select count(*)::int n from public.pin_attempts where not success and created_at > now() - interval '2 hours'`);
    expect(kept.rows[0]!.n).toBe(2);
  });
});

describe("admin audit log", () => {
  it("records staff, PIN, tablet and lockout changes with the acting manager, and never a PIN or hash", async () => {
    const hash = "c".repeat(64);
    const staffId = await mgr(async (q) => (await q(`select public.create_staff($1, 'Audit Person', $2) as id`, [a.facilityId, hash]))[0]!.id as string);
    await mgr((q) => q(`select public.set_staff_pin($1, $2)`, [staffId, "d".repeat(64)]));
    await mgr((q) => q(`select public.set_staff_active($1, false)`, [staffId]));
    await mgr((q) => q(`select public.set_staff_active($1, true)`, [staffId]));
    const kioskId = await mgr(async (q) => (await q(`select public.create_kiosk($1, 'Audit tablet', $2) as id`, [a.facilityId, "9".repeat(63) + "1"]))[0]!.id as string);
    await mgr((q) => q(`select public.reissue_kiosk_enrolment($1, $2)`, [kioskId, "9".repeat(63) + "2"]));
    await mgr((q) => q(`select public.revoke_kiosk($1)`, [kioskId]));

    const log = await mgr((q) => q(`select action, subject_id, detail, actor_user_id, actor_email from public.audit_log order by created_at, action`));
    const actions = log.map((r) => r.action);
    for (const expected of ["staff_created", "staff_pin_reset", "staff_deactivated", "staff_reactivated", "kiosk_created", "kiosk_link_reissued", "kiosk_revoked"]) {
      expect(actions, expected).toContain(expected);
    }
    expect(log.every((r) => r.actor_user_id === a.userId && r.actor_email === `${a.userId.slice(0, 8)}@example.test`)).toBe(true);
    expect(JSON.stringify(log)).not.toMatch(/[0-9a-f]{64}/);
    expect(log.find((r) => r.action === "staff_created" && r.subject_id === staffId)).toMatchObject({ subject_id: staffId, detail: "Audit Person" });
  });

  it("is isolated per organisation, closed to anonymous users, and append-only for every role", async () => {
    const seenByB = await mgr((q) => q(`select count(*)::int n from public.audit_log where org_id = '${a.orgId}'`), f.b);
    expect(seenByB[0]!.n).toBe(0);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select * from public.audit_log`))).rejects.toThrow(/permission denied/i);
    for (const [role, uid] of [["authenticated", a.userId], ["service_role", null], ["anon", null]] as const) {
      for (const sql of [`update public.audit_log set detail = 'x'`, `delete from public.audit_log`, `truncate public.audit_log`,
        `insert into public.audit_log (org_id, actor_user_id, action) values ('${a.orgId}', '${a.userId}', 'kiosk_created')`]) {
        await expect(withRole(db, role, uid, (tx) => tx.query(sql)), `${role}: ${sql}`).rejects.toThrow(/permission denied/i);
      }
    }
    await expect(db.query(`update public.audit_log set detail = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.audit_log`)).rejects.toThrow(/append-only/);
  });

  it("failed or unauthorised changes leave no audit entry", async () => {
    const before = (await db.query<{ n: number }>(`select count(*)::int n from public.audit_log`)).rows[0]!.n;
    await expect(mgr((q) => q(`select public.create_staff($1, 'Intruder', $2)`, [f.b.facilityId, "e".repeat(64)]))).rejects.toThrow(/Not authorised/);
    await expect(mgr((q) => q(`select public.create_staff($1, 'Dup', $2)`, [a.facilityId, a.staff[0]!.hash]))).rejects.toThrow(/duplicate key|unique/i);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_log`)).rows[0]!.n).toBe(before);
  });
});

describe("function hygiene", () => {
  it("every function in the public schema pins its search_path", async () => {
    const r = await db.query<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'
         and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
    expect(r.rows.map((x) => x.proname)).toEqual([]);
  });
});
