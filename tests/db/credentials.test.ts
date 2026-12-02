import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PEPPER, act, bootstrapSql, buildFixtures, createDb, randomHash, registerSignIn, withRole, type Fixtures, type Org } from "./helpers";
import { hashSetupCode, hashSignIn } from "@/lib/pin";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

const mgr = (fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>, org: Org = a) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const setup = async (o: { ref: string; code: string; pin: string; source?: string; org?: Org }) => {
  const org = o.org ?? a;
  return withRole(db, "service_role", null, async (tx) =>
    (await tx.query<{ r: Record<string, unknown> }>(`select public.complete_pin_setup($1, $2, $3, $4, $5) as r`,
      [org.facilityId, o.ref, hashSetupCode(PEPPER, org.orgId, o.ref, o.code), hashSignIn(PEPPER, org.orgId, o.ref, o.pin), o.source ?? "src:setup"])).rows[0]!.r);
};
let n = 0;
const newPerson = async (code = "ABCD2345", org: Org = a) => {
  const ref = `new-person-${++n}`;
  const id = (await mgr(async (q) => (await q(`select public.create_staff($1, 'New Person ${n}', $2, $3) as id`,
    [org.facilityId, ref, hashSetupCode(PEPPER, org.orgId, ref, code)]))[0]!.id as string, org)) as string;
  return { ref, id, code };
};

describe("first-time PIN setup with a one-time code", () => {
  it("a new person cannot sign in until they set a PIN; then the PIN works and the code is spent", async () => {
    const p = await newPerson();
    registerSignIn(a.facilityId, "482915", a.orgId, p.ref);
    expect(await act(db, { pin: "482915", facilityId: a.facilityId, qr: a.assets[0]!.qr })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await setup({ ref: p.ref, code: p.code, pin: "482915" })).toEqual({ ok: true });
    expect(await act(db, { pin: "482915", facilityId: a.facilityId, qr: a.assets[0]!.qr })).toMatchObject({ ok: true, staff_name: expect.stringContaining("New Person") });
    expect(await setup({ ref: p.ref, code: p.code, pin: "999111" })).toMatchObject({ ok: false, code: "setup_invalid" });
  });

  it("the Employee ID alone is never enough: wrong, missing or someone else's code all fail the same way", async () => {
    const p = await newPerson("WXYZ2345");
    const q = await newPerson("KLMN6789");
    const wrong = await setup({ ref: p.ref, code: "AAAA2222", pin: "482915" });
    const others = await setup({ ref: p.ref, code: q.code, pin: "482915" });
    const ghost = await setup({ ref: "no-such-person", code: p.code, pin: "482915" });
    for (const r of [wrong, others, ghost]) expect(r).toMatchObject({ ok: false, code: "setup_invalid" });
    expect(wrong).toEqual(ghost);
    const state = await db.query<{ credential_state: string }>(`select credential_state from public.people where lower(employee_ref) = $1`, [p.ref]);
    expect(state.rows[0]!.credential_state).toBe("setup_pending");
  });

  it("codes expire after 7 days", async () => {
    const p = await newPerson("EXPD2345");
    await db.query(`update public.people set setup_expires_at = now() - interval '1 minute' where lower(employee_ref) = $1`, [p.ref]);
    expect(await setup({ ref: p.ref, code: p.code, pin: "482915" })).toMatchObject({ ok: false, code: "setup_invalid" });
  });

  it("guessing codes is rate limited per ID and source, and failures are recorded", async () => {
    const p = await newPerson("RATE2345");
    for (let i = 0; i < 5; i++) await setup({ ref: p.ref, code: "ZZZZ2222", pin: "482915", source: "src:guesser" });
    expect(await setup({ ref: p.ref, code: p.code, pin: "482915", source: "src:guesser" })).toMatchObject({ ok: false, code: "rate_limited" });
    const logged = await db.query<{ n: number }>(`select count(*)::int n from public.pin_attempts where subject = $1 and kind = 'setup' and not success`, [p.ref]);
    expect(logged.rows[0]!.n).toBe(5);
    expect(await setup({ ref: p.ref, code: p.code, pin: "482915", source: "src:legit" })).toEqual({ ok: true });
  });

  it("a deactivated person cannot complete setup", async () => {
    const p = await newPerson("DEAD2345");
    await mgr((q) => q(`select public.set_staff_active($1, false)`, [p.id]));
    expect(await setup({ ref: p.ref, code: p.code, pin: "482915" })).toMatchObject({ ok: false, code: "setup_invalid" });
  });

  it("only the server (service_role) can complete a setup", async () => {
    for (const [role, ok] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.complete_pin_setup(uuid,text,text,text,text)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });
});

describe("PINs belong to a person", () => {
  it("two people can choose the same PIN, and their hashes differ", async () => {
    const x = await newPerson("SAME2345"); const y = await newPerson("SAME6789");
    expect(await setup({ ref: x.ref, code: x.code, pin: "571936" })).toEqual({ ok: true });
    expect(await setup({ ref: y.ref, code: y.code, pin: "571936" })).toEqual({ ok: true });
    const h = await db.query<{ n: number }>(`select count(distinct pin_hash)::int n from public.people where lower(employee_ref) in ($1, $2)`, [x.ref, y.ref]);
    expect(h.rows[0]!.n).toBe(2);
  });

  it("a PIN is useless with someone else's Employee ID", async () => {
    const [p0, p1] = a.staff;
    const r = await act(db, { pin: p0!.pin, ref: p1!.ref, facilityId: a.facilityId, qr: a.assets[0]!.qr, source: "src:swap" });
    expect(r).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("an Employee ID typed in any letter case signs in the same person", async () => {
    const [p0] = a.staff;
    const r = await act(db, { pin: p0!.pin, ref: p0!.ref.toUpperCase(), facilityId: a.facilityId, qr: a.assets[0]!.qr, source: "src:case" });
    expect(r.ok).toBe(true);
  });

  it("a person who is not active, or whose state is not 'active', can never sign in even if a hash is stored", async () => {
    const x = await newPerson("STAT2345");
    expect(await setup({ ref: x.ref, code: x.code, pin: "571936" })).toEqual({ ok: true });
    await db.query(`update public.people set credential_state = 'legacy' where lower(employee_ref) = $1`, [x.ref]);
    expect(await act(db, { pin: "571936", ref: x.ref, facilityId: a.facilityId, qr: a.assets[0]!.qr, source: "src:legacy" })).toMatchObject({ ok: false, code: "invalid_pin" });
  });
});

describe("manager side", () => {
  it("issuing a setup code ends the old PIN, can assign a missing Employee ID, and refuses a duplicate", async () => {
    const [p0, p1] = a.staff;
    await mgr((q) => q(`select public.issue_setup_code($1, null, $2)`, [p1!.id, randomHash()]));
    expect(await act(db, { pin: p1!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, source: "src:reissue" })).toMatchObject({ ok: false });
    await expect(mgr((q) => q(`select public.issue_setup_code($1, $2, $3)`, [p1!.id, p0!.ref, randomHash()]))).rejects.toThrow(/duplicate key|unique/i);
    await db.query(`update public.people set employee_ref = null where id = (select person_id from public.staff where id = $1)`, [p1!.id]);
    await expect(mgr((q) => q(`select public.issue_setup_code($1, null, $2)`, [p1!.id, randomHash()]))).rejects.toThrow(/needs an Employee ID/);
    await mgr((q) => q(`select public.issue_setup_code($1, $2, $3)`, [p1!.id, p1!.ref, randomHash()]));
    const s = await db.query<{ employee_ref: string; credential_state: string }>(`select employee_ref, credential_state from public.people where id = (select person_id from public.staff where id = $1)`, [p1!.id]);
    expect(s.rows[0]).toEqual({ employee_ref: p1!.ref, credential_state: "setup_pending" });
  });

  it("managers can see who still needs to set up, but never any hash", async () => {
    const r = await mgr((q) => q(`select employee_ref, credential_state from public.people where org_id = '${a.orgId}'`)) as { credential_state: string }[];
    expect(r.some((x) => x.credential_state === "setup_pending")).toBe(true);
    for (const col of ["pin_hash", "setup_hash"]) {
      await expect(mgr((q) => q(`select ${col} from public.people`))).rejects.toThrow(/permission denied/i);
    }
    await expect(mgr((q) => q(`select * from public.people`))).rejects.toThrow(/permission denied/i);
  });

  it("people are isolated per organisation", async () => {
    const seen = await mgr((q) => q(`select count(*)::int n from public.people where org_id = '${a.orgId}'`), f.b) as { n: number }[];
    expect(seen[0]!.n).toBe(0);
  });
});

describe("migrating existing credentials", () => {
  it("existing staff become 'legacy' people that cannot collect until a manager issues a setup code", async () => {
    const old = new PGlite({ extensions: { pgcrypto } });
    await old.exec(bootstrapSql());
    const dir = join(__dirname, "..", "..", "supabase", "migrations");
    const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
    const idx = files.findIndex((x) => x.includes("credentials"));
    for (const file of files.slice(0, idx)) await old.exec(readFileSync(join(dir, file), "utf8"));
    const user = "eeeeeeee-0000-4000-8000-0000000000c1";
    await old.query(`insert into auth.users (id, email) values ($1, 'o@example.test')`, [user]);
    const org = (await old.query<{ id: string }>(`insert into public.organizations (name) values ('Old Org') returning id`)).rows[0]!.id;
    const fac = (await old.query<{ id: string }>(`insert into public.facilities (org_id, name) values ($1, 'Old Fac') returning id`, [org])).rows[0]!.id;
    await old.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [user, org]);
    const oldHash = "a".repeat(64);
    await old.query(`insert into public.staff (org_id, facility_id, display_name, pin_hash, employee_ref) values ($1, $2, 'Has ID', $3, 'E-77'), ($1, $2, 'No ID', $4, null)`, [org, fac, oldHash, "b".repeat(64)]);
    await old.exec(readFileSync(join(dir, files[idx]!), "utf8"));
    const p = await old.query<{ display_name: string; employee_ref: string | null; credential_state: string; pin_hash: string | null }>(
      `select s.display_name, p.employee_ref, p.credential_state, p.pin_hash from public.staff s join public.people p on p.id = s.person_id order by 1`);
    expect(p.rows).toEqual([
      { display_name: "Has ID", employee_ref: "E-77", credential_state: "legacy", pin_hash: null },
      { display_name: "No ID", employee_ref: null, credential_state: "legacy", pin_hash: null },
    ]);
    await old.close();
  });
});
