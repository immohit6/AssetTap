import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIT_LABEL } from "@/lib/audit";
import { addStaffWithPin, act, bootstrapSql, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

const mgr = (fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>, org: Org = a) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const ledger = async (staffId: string) =>
  (await db.query<{ id: string; type: string; asset_id: string; created_at: string; response: Record<string, unknown> | null }>(
    `select id, type, asset_id, created_at, response from public.asset_events where staff_id = $1 order by created_at, id`, [staffId])).rows;

describe("names are not written into the permanent record", () => {
  it("new events carry no staff name, yet a retry of the same request still answers with the name", async () => {
    const who = a.staff[0]!;
    const key = newKey();
    const first = await act(db, { action: "collect", pin: who.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, key });
    expect(first).toMatchObject({ ok: true, staff_name: who.name });
    const stored = await db.query<{ response: Record<string, unknown> }>(`select response from public.asset_events where idempotency_key = $1`, [key]);
    expect(stored.rows[0]!.response).not.toHaveProperty("staff_name");
    expect(JSON.stringify(stored.rows[0]!.response)).not.toContain(who.name);
    const replay = await act(db, { action: "collect", pin: who.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, key });
    expect(replay).toEqual(first);
    await act(db, { action: "return", pin: who.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr });
  });
});

describe("anonymising a person keeps history intact", () => {
  it("removes name and Employee ID everywhere; every event, time and asset is unchanged", async () => {
    const made = await addStaffWithPin(db, a.userId, a, "Leaver Example", "leaver-1", "482915");
    await act(db, { action: "collect", pin: "482915", facilityId: a.facilityId, qr: a.assets[1]!.qr });
    await act(db, { action: "return", pin: "482915", facilityId: a.facilityId, qr: a.assets[1]!.qr });
    await db.query(`update public.asset_events set response = response || '{"staff_name":"Leaver Example"}'::jsonb where staff_id = $1`, [made.id]).catch(() => {});   // old rows (blocked on purpose)
    const before = await ledger(made.id);
    const others = (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where staff_id <> $1`, [made.id])).rows[0]!.n;
    expect(before.length).toBe(2);

    await expect(mgr((q) => q(`select public.anonymise_staff($1)`, [made.id]))).rejects.toThrow(/Deactivate this person/);
    await mgr((q) => q(`select public.set_staff_active($1, false)`, [made.id]));
    const auditBefore = (await db.query<{ n: number }>(`select count(*)::int n from public.audit_log`)).rows[0]!.n;
    await mgr((q) => q(`select public.anonymise_staff($1)`, [made.id]));

    const after = await ledger(made.id);
    expect(after.map((e) => [e.id, e.type, e.asset_id, e.created_at])).toEqual(before.map((e) => [e.id, e.type, e.asset_id, e.created_at]));
    for (const e of after) expect(JSON.stringify(e.response ?? {})).not.toContain("Leaver");
    const s = await db.query<{ display_name: string }>(`select display_name from public.staff where id = $1`, [made.id]);
    expect(s.rows[0]!.display_name).toBe("Former staff member");
    const p = await db.query<{ employee_ref: string | null; pin_hash: string | null }>(`select employee_ref, pin_hash from public.people where id = (select person_id from public.staff where id = $1)`, [made.id]);
    expect(p.rows[0]).toEqual({ employee_ref: null, pin_hash: null });
    const log = await db.query<{ detail: string | null }>(`select detail from public.audit_log where subject_id = $1 and action <> 'staff_anonymised'`, [made.id]);
    expect(log.rows.length).toBeGreaterThan(0);
    for (const r of log.rows) expect(r.detail).toBe("Redacted for privacy");
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_log`)).rows[0]!.n).toBe(auditBefore + 1);     // nothing deleted; one new entry
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where action = 'staff_anonymised'`)).rows[0]!.n).toBe(1);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where staff_id <> $1`, [made.id])).rows[0]!.n).toBe(others);
    const view = await mgr((q) => q(`select staff_name from public.event_log where staff_id = '${made.id}'`)) as { staff_name?: string }[];
    expect(view.length).toBe(2);
    expect(view.every((v) => v.staff_name === "Former staff member")).toBe(true);
    expect(await act(db, { pin: "482915", ref: "leaver-1", facilityId: a.facilityId, qr: a.assets[1]!.qr, source: "src:gone" })).toMatchObject({ ok: false });
  });

  it("other people's records are untouched, and another organisation cannot do it", async () => {
    const other = a.staff[1]!;
    const before = await ledger(other.id);
    await mgr((q) => q(`select public.set_staff_active($1, false)`, [other.id]));
    await expect(mgr((q) => q(`select public.anonymise_staff($1)`, [other.id]), f.b)).rejects.toThrow(/Not authorised/);
    expect(await ledger(other.id)).toEqual(before);
    await mgr((q) => q(`select public.set_staff_active($1, true)`, [other.id]));
  });

  it("only managers can call it", async () => {
    for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.anonymise_staff(uuid)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });
});

describe("the ledgers are still append-only", () => {
  it("nobody can edit or delete anything directly, even with the redaction switch on", async () => {
    const e = (await db.query<{ id: string }>(`select id from public.asset_events limit 1`)).rows[0]!.id;
    await expect(db.query(`update public.asset_events set type = 'retired' where id = $1`, [e])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.asset_events where id = $1`, [e])).rejects.toThrow(/append-only/);
    await db.exec(`select set_config('assettap.ledger_redact', 'on', false)`);
    await expect(db.query(`update public.asset_events set type = 'retired' where id = $1`, [e])).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.asset_events set created_at = now() where id = $1`, [e])).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.asset_events set note = 'x' where id = $1`, [e])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.asset_events where id = $1`, [e])).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.audit_log set action = 'kiosk_created', detail = 'Redacted for privacy'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.audit_log set actor_email = null, detail = 'Redacted for privacy'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.audit_log set detail = 'anything else'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.audit_log`)).rejects.toThrow(/append-only/);
    await db.exec(`select set_config('assettap.ledger_redact', 'off', false)`);
  });

  it("an app role cannot turn the switch on and edit: it has no write privilege at all", async () => {
    for (const role of ["authenticated", "service_role", "anon"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, async (tx) => {
        await tx.query(`select set_config('assettap.ledger_redact', 'on', true)`);
        await tx.query(`update public.asset_events set response = response - 'staff_name'`);
      }), role).rejects.toThrow(/permission denied/i);
    }
  });
});

describe("existing stored names are scrubbed when the migration is applied", () => {
  it("removes staff_name from old responses and changes nothing else", async () => {
    const old = new PGlite({ extensions: { pgcrypto } });
    await old.exec(bootstrapSql());
    const dir = join(__dirname, "..", "..", "supabase", "migrations");
    const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
    const idx = files.findIndex((x) => x.includes("ledger_privacy"));
    for (const file of files.slice(0, idx)) await old.exec(readFileSync(join(dir, file), "utf8"));
    const user = "eeeeeeee-0000-4000-8000-0000000000d1";
    await old.query(`insert into auth.users (id, email) values ($1, 'o@example.test')`, [user]);
    const org = (await old.query<{ id: string }>(`insert into public.organizations (name) values ('O') returning id`)).rows[0]!.id;
    const fac = (await old.query<{ id: string }>(`insert into public.facilities (org_id, name) values ($1, 'F') returning id`, [org])).rows[0]!.id;
    const person = (await old.query<{ id: string }>(`insert into public.people (org_id, employee_ref, credential_state, pin_hash) values ($1, 'e1', 'active', $2) returning id`, [org, "a".repeat(64)])).rows[0]!.id;
    const staff = (await old.query<{ id: string }>(`insert into public.staff (org_id, facility_id, display_name, person_id) values ($1, $2, 'Named Person', $3) returning id`, [org, fac, person])).rows[0]!.id;
    const asset = (await old.query<{ id: string }>(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, 'Phone', 'PHONE1', public._new_qr_token()) returning id`, [org, fac])).rows[0]!.id;
    await old.query(`insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, idempotency_key, response) values ($1, $2, $3, $4, 'collected', 'old-key-1', $5::jsonb)`,
      [org, fac, asset, staff, JSON.stringify({ ok: true, action: "collect", staff_name: "Named Person", asset: { id: asset } })]);
    const before = (await old.query(`select id, type, asset_id, created_at, idempotency_key from public.asset_events`)).rows;
    await old.exec(readFileSync(join(dir, files[idx]!), "utf8"));
    const r = await old.query<{ response: Record<string, unknown> }>(`select response from public.asset_events`);
    expect(r.rows[0]!.response).toEqual({ ok: true, action: "collect", asset: { id: asset } });
    expect((await old.query(`select id, type, asset_id, created_at, idempotency_key from public.asset_events`)).rows).toEqual(before);
    await old.close();
  });
});

describe("the admin log", () => {
  it("every action the database accepts has a plain-English label in the viewer", async () => {
    const def = (await db.query<{ d: string }>(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'audit_log_action_check'`)).rows[0]!.d;
    const actions = [...def.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(actions.length).toBeGreaterThan(10);
    for (const a of actions) expect(AUDIT_LABEL, a).toHaveProperty(a);
  });
});
