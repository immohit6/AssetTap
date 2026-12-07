/**
 * TRUE concurrency tests against a real PostgreSQL server (separate connections, real row locks).
 * PGlite is single-connection, so it cannot prove this. Skipped unless TEST_DATABASE_URL is set, e.g.
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test
 * The URL must point at a server where creating a throw-away database and the roles anon /
 * authenticated / service_role is acceptable (a local dev server, never a shared one).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import { bootstrapSql, migrationSql, PEPPER, type ActionResult } from "./helpers";
import { hashSetupCode, hashSignIn } from "@/lib/pin";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite("real Postgres: concurrent staff actions", () => {
  const dbName = `assettap_test_${randomBytes(4).toString("hex")}`;
  let admin: pg.Client;
  let pool: pg.Pool;
  let facilityId = "";
  let orgId = "";
  const staff: { id: string; pin: string; ref: string }[] = [];
  const assets: { id: string; qr: string }[] = [];

  async function act(a: { action?: string; pin: string; ref?: string; qr: string; key?: string; source?: string; toRef?: string }): Promise<ActionResult> {
    const ref = a.ref ?? staff.find((x) => x.pin === a.pin)?.ref ?? "ghost";
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role service_role");
      const r = await c.query(`select public.perform_asset_action($1, $2, $3, $4, $5, $6, p_to_ref => $7) as r`,
        [a.action ?? "collect", ref, hashSignIn(PEPPER, orgId, ref, a.pin), a.key ?? randomBytes(8).toString("hex"), a.source ?? "src:test", a.qr, a.toRef ?? null]);
      await c.query("commit");
      return r.rows[0].r;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  const one = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0];

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const u = new URL(url!);
    u.pathname = `/${dbName}`;
    pool = new pg.Pool({ connectionString: u.toString(), max: 30 });
    pool.on("error", () => {}); // idle clients may be dropped during teardown
    await pool.query(bootstrapSql());
    for (const sql of migrationSql()) await pool.query(sql);

    const user = "eeeeeeee-0000-4000-8000-00000000000e";
    await pool.query(`insert into auth.users (id, email) values ($1, 'e@example.test')`, [user]);
    orgId = (await one(`insert into public.organizations (name) values ('Conc Org') returning id`)).id;
    await pool.query(`insert into public.org_billing (org_id, plan_key, status, pilot_approved_at) values ($1, 'pilot', 'active', now()) on conflict (org_id) do nothing`, [orgId]); // approved pilot = paid-up access (D-051)
    facilityId = (await one(`insert into public.facilities (org_id, name) values ($1, 'Conc Facility') returning id`, [orgId])).id;
    for (let i = 0; i < 24; i++) {
      const pin = String(100000 + i);
      const ref = `conc-${i}`;
      const person = await one(`insert into public.people (org_id, employee_ref, credential_state, pin_hash, pin_set_at) values ($1, $2, 'active', $3, now()) returning id`,
        [orgId, ref, hashSignIn(PEPPER, orgId, ref, pin)]);
      const r = await one(`insert into public.staff (org_id, facility_id, display_name, person_id) values ($1, $2, $3, $4) returning id`,
        [orgId, facilityId, `Staff ${i}`, person.id]);
      staff.push({ id: r.id, pin, ref });
    }
    for (let i = 0; i < 6; i++) {
      const r = await one(
        `insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, $4, public._new_qr_token()) returning id, qr_token`,
        [orgId, facilityId, `Asset ${i}`, `CONC0${i}`]);
      assets.push({ id: r.id, qr: r.qr_token });
    }
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`drop database if exists ${dbName}`);
      await admin.end();
    }
  });

  it("24 people collect the same asset at the same instant: exactly one winner", async () => {
    const results = await Promise.all(staff.map((s) => act({ pin: s.pin, qr: assets[0]!.qr, source: `src:${s.id}` })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => r.code === "already_collected" || r.code === "already_yours")).toBe(true);
    expect((await one(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [assets[0]!.id])).n).toBe(1);
    expect((await one(`select count(*)::int n from public.asset_events where asset_id = $1 and type = 'collected'`, [assets[0]!.id])).n).toBe(1);
    expect((await one(`select status from public.assets where id = $1`, [assets[0]!.id])).status).toBe("checked_out");
  });

  it("the partial unique index rejects a second open custody row from a separate connection", async () => {
    await expect(pool.query(`insert into public.custody (org_id, facility_id, asset_id, staff_id) values ($1, $2, $3, $4)`,
      [orgId, facilityId, assets[0]!.id, staff[5]!.id])).rejects.toThrow(/custody_one_open_per_asset/);
  });

  it("20 parallel retries with one idempotency key: one event, identical responses", async () => {
    const key = "idem-" + randomBytes(8).toString("hex");
    const out = await Promise.all(Array.from({ length: 20 }, () => act({ pin: staff[0]!.pin, qr: assets[1]!.qr, key, source: "src:retry" })));
    expect(out.every((r) => r.ok)).toBe(true);
    expect(new Set(out.map((r) => JSON.stringify(r))).size).toBe(1);
    expect((await one(`select count(*)::int n from public.asset_events where asset_id = $1 and type = 'collected'`, [assets[1]!.id])).n).toBe(1);
  });

  it("racing collect vs. collect+return across several assets never double-books", async () => {
    const jobs: Promise<ActionResult>[] = [];
    for (const a of assets.slice(2)) {
      for (const s of staff.slice(0, 6)) jobs.push(act({ pin: s.pin, qr: a.qr, source: `src:${s.id}` }));
    }
    await Promise.all(jobs);
    const dup = await one(`select count(*)::int n from (select asset_id from public.custody where returned_at is null group by asset_id having count(*) > 1) x`);
    expect(dup.n).toBe(0);
    for (const a of assets.slice(2)) {
      expect((await one(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [a.id])).n).toBe(1);
    }
  });

  it("40 parallel wrong-PIN guesses at one ID from one source: exactly 5 counted, the rest rate limited", async () => {
    const out = await Promise.all(Array.from({ length: 40 }, (_, i) =>
      act({ action: "lookup", pin: String(900000 + i), ref: staff[20]!.ref, qr: assets[2]!.qr, source: "src:burst" })));
    expect(out.filter((r) => r.code === "invalid_pin")).toHaveLength(5);
    expect(out.filter((r) => r.code === "rate_limited")).toHaveLength(35);
    // and the correct PIN from that source is refused too, but a colleague from the same source is fine
    expect(await act({ action: "lookup", pin: staff[20]!.pin, qr: assets[2]!.qr, source: "src:burst" })).toMatchObject({ code: "rate_limited" });
    expect(await act({ action: "lookup", pin: staff[21]!.pin, qr: assets[2]!.qr, source: "src:burst" })).toMatchObject({ ok: true });
  });

  it("S-4: eight parallel organisation sign-ups by one user create exactly one organisation", async () => {
    const user = "ffffffff-0000-4000-8000-00000000000f";
    await pool.query(`insert into auth.users (id, email) values ($1, 'race@example.test')`, [user]);
    const attempt = async () => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
        await c.query("set local role authenticated");
        await c.query("select public.create_organization_with_facility('Race Org', 'Race Site')");
        await c.query("commit");
        return "created";
      } catch (e) {
        await c.query("rollback").catch(() => {});
        return /already belong/.test((e as Error).message) ? "refused" : "ERROR: " + (e as Error).message;
      } finally { c.release(); }
    };
    const out = await Promise.all(Array.from({ length: 8 }, attempt));
    expect(out.filter((x) => x === "created")).toHaveLength(1);
    expect(out.filter((x) => x === "refused")).toHaveLength(7);
    expect((await one(`select count(*)::int n from public.memberships where user_id = $1`, [user])).n).toBe(1);
  });

  it("S-6: storms of overlapping collect and return from one person never raise a constraint error", async () => {
    const asset = assets[5]!;
    const who = staff[10]!;
    await pool.query(`update public.custody set returned_at = greatest(now(), checked_out_at) where asset_id = $1 and returned_at is null`, [asset.id]);
    await pool.query(`update public.assets set status = 'available' where id = $1`, [asset.id]);
    const errors: string[] = [];
    for (let round = 0; round < 6; round++) {
      const ops = Array.from({ length: 16 }, (_, i) => act({ action: i % 2 === 0 ? "collect" : "return", pin: who.pin, qr: asset.qr, source: `src:storm-${i}` }).catch((e) => { errors.push(String(e.message)); return null; }));
      await Promise.all(ops);
    }
    expect(errors).toEqual([]);
    expect((await one(`select count(*)::int n from public.custody where returned_at < checked_out_at`)).n).toBe(0);
    expect((await one(`select count(*)::int n from (select asset_id from public.custody where returned_at is null group by asset_id having count(*) > 1) x`)).n).toBe(0);
  });

  it("parallel guesses at many different IDs from one source stop at exactly 20", async () => {
    await pool.query(`delete from public.pin_attempts`);
    const out = await Promise.all(Array.from({ length: 60 }, (_, i) =>
      act({ action: "lookup", pin: "123456", ref: `stuff-${i}`, qr: assets[2]!.qr, source: "src:stuffer" })));
    expect(out.filter((r) => r.code === "invalid_pin")).toHaveLength(20);
    expect(out.filter((r) => r.code === "rate_limited")).toHaveLength(40);
    expect(await act({ action: "lookup", pin: staff[0]!.pin, qr: assets[2]!.qr, source: "src:other" })).toMatchObject({ ok: true });
  });

  it("parallel guesses at one ID from many label sources stop at exactly 15, and the tablet path is untouched", async () => {
    await pool.query(`delete from public.pin_attempts`);
    const out = await Promise.all(Array.from({ length: 40 }, (_, i) =>
      act({ action: "lookup", pin: String(700000 + i), ref: staff[22]!.ref, qr: assets[2]!.qr, source: `src:spread-${i}` })));
    expect(out.filter((r) => r.code === "invalid_pin")).toHaveLength(15);
    expect(out.filter((r) => r.code === "rate_limited")).toHaveLength(25);
    expect(await act({ action: "lookup", pin: staff[23]!.pin, qr: assets[2]!.qr, source: "src:spread-new" })).toMatchObject({ ok: true });
  });

  it("hand-overs: parallel offers of one item allow exactly one", async () => {
    const asset = assets[4]!;
    await pool.query(`update public.transfers set status = 'cancelled', resolved_at = now(), resolved_by = 'system' where status = 'pending'`);
    await pool.query(`update public.custody set returned_at = now() where returned_at is null and asset_id = $1`, [asset.id]);
    await pool.query(`update public.assets set status = 'available' where id = $1`, [asset.id]);
    expect((await act({ pin: staff[12]!.pin, qr: asset.qr, source: "src:giver" })).ok).toBe(true);
    const out = await Promise.all([13, 14, 15, 13, 14, 15].map((i, n) =>
      act({ action: "offer_transfer", pin: staff[12]!.pin, toRef: staff[i]!.ref, qr: asset.qr, source: `src:offer-${n}` })));
    expect(out.filter((r) => r.ok)).toHaveLength(1);
    expect(out.filter((r) => !r.ok).every((r) => r.code === "transfer_pending")).toBe(true);
    expect((await one(`select count(*)::int n from public.transfers where asset_id = $1 and status = 'pending'`, [asset.id])).n).toBe(1);
  });

  it("hand-overs: accept, return, cancel and decline racing never leave two holders or a stale offer, and accept excludes everything else", async () => {
    const asset = assets[5]!;
    for (let round = 0; round < 8; round++) {
      await pool.query(`update public.transfers set status = 'cancelled', resolved_at = now(), resolved_by = 'system' where status = 'pending'`);
      await pool.query(`update public.custody set returned_at = now() where returned_at is null and asset_id = $1`, [asset.id]);
      await pool.query(`update public.assets set status = 'available' where id = $1`, [asset.id]);
      const giver = staff[16]!, taker = staff[17]!;
      expect((await act({ pin: giver.pin, qr: asset.qr, source: `src:g${round}` })).ok).toBe(true);
      expect((await act({ action: "offer_transfer", pin: giver.pin, toRef: taker.ref, qr: asset.qr, source: `src:g${round}` })).ok).toBe(true);
      const out = await Promise.all([
        act({ action: "accept_transfer", pin: taker.pin, qr: asset.qr, source: `src:t${round}` }),
        act({ action: "return", pin: giver.pin, qr: asset.qr, source: `src:r${round}` }),
        act({ action: "cancel_transfer", pin: giver.pin, qr: asset.qr, source: `src:c${round}` }),
        act({ action: "decline_transfer", pin: taker.pin, qr: asset.qr, source: `src:d${round}` }),
      ]);
      // Accepting excludes everything else (the giver no longer holds it, the offer is spent). Otherwise cancel or decline may
      // legitimately be followed by a return, but accept never succeeds after any of them.
      if (out[0]!.ok) expect(out.filter((r) => r.ok), `round ${round}`).toHaveLength(1);
      else expect(out.filter((r) => r.ok).length, `round ${round}`).toBeGreaterThanOrEqual(1);
      expect(out[2]!.ok && out[3]!.ok, `round ${round}: cancel and decline cannot both succeed`).toBe(false);
      expect((await one(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [asset.id])).n).toBeLessThanOrEqual(1);
      expect((await one(`select count(*)::int n from public.transfers where asset_id = $1 and status = 'pending'`, [asset.id])).n).toBe(0);
      const holder = (await one(`select staff_id from public.custody where asset_id = $1 and returned_at is null`, [asset.id]))?.staff_id;
      if (out[0]!.ok) expect(holder).toBe(taker.id); else if (out[1]!.ok) expect(holder).toBeUndefined(); else expect(holder).toBe(giver.id);
    }
    expect((await one(`select count(*)::int n from public.custody where returned_at < checked_out_at`)).n).toBe(0);
  });

  it("notifications: eight workers claiming at once never receive the same message, and none is lost", async () => {
    await pool.query(`delete from public.notification_outbox`);
    const owner = "eeeeeeee-0000-4000-8000-00000000000e";
    await pool.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner') on conflict do nothing`, [owner, orgId]);
    await pool.query(`insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
                      select $1, $2, 'fault', 'conc:' || g, $3, 'e@example.test', '{}'::jsonb, '2026-01-01T00:00:00Z' from generate_series(1, 200) g`, [orgId, facilityId, owner]);
    const claims = await Promise.all(Array.from({ length: 8 }, async () => {
      const c = await pool.connect();
      try {
        await c.query("begin"); await c.query("set local role service_role");
        const r = await c.query(`select id from public.claim_notifications(50, '2026-06-01T00:00:00Z')`);
        await c.query("commit");
        return r.rows.map((x) => x.id as string);
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    }));
    const all = claims.flat();
    expect(all).toHaveLength(200);
    expect(new Set(all).size).toBe(200);
    expect((await one(`select count(*)::int n from public.notification_outbox where status = 'sending' and attempts = 1`)).n).toBe(200);
  });

  it("alerts: parallel sweeps queue each alert once per person", async () => {
    await pool.query(`delete from public.notification_outbox`);
    await pool.query(`insert into public.memberships (user_id, org_id, role) values ('eeeeeeee-0000-4000-8000-00000000000e', $1, 'owner') on conflict do nothing`, [orgId]);
    await pool.query(`update public.facilities set alerts_enabled = true, grace_minutes = 0 where id = $1`, [facilityId]);
    await pool.query(`update public.custody set returned_at = now() where returned_at is null and asset_id in ($1, $2)`, [assets[0]!.id, assets[1]!.id]);
    await pool.query(`update public.assets set status = 'available' where id in ($1, $2)`, [assets[0]!.id, assets[1]!.id]);
    for (const [i, asset] of [assets[0]!, assets[1]!].entries()) {
      expect((await act({ pin: staff[18 + i]!.pin, qr: asset.qr, source: `src:sweep${i}` })).ok).toBe(true);
    }
    await pool.query(`update public.custody set due_at = '2026-01-01T00:00:00Z' where returned_at is null and asset_id in ($1, $2)`, [assets[0]!.id, assets[1]!.id]);
    await Promise.all(Array.from({ length: 6 }, async () => {
      const c = await pool.connect();
      try { await c.query("begin"); await c.query("set local role service_role"); await c.query(`select public.sweep_alerts('2026-06-01T00:00:00Z')`); await c.query("commit"); }
      catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    }));
    const dup = await one(`select count(*)::int n from (select dedupe_key, recipient_user_id from public.notification_outbox group by 1, 2 having count(*) > 1) x`);
    expect(dup.n).toBe(0);
    const total = await one(`select count(*)::int n from public.notification_outbox where kind like 'overdue%'`);
    expect(total.n).toBeGreaterThan(0);
  });

  it("auto-missing racing with a return: exactly one of them takes effect, and the item is never both returned and missing", async () => {
    const made = await one(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, 'Auto-missing item', 'CONC06', public._new_qr_token()) returning id, qr_token`, [orgId, facilityId]);
    const asset = { id: made.id as string, qr: made.qr_token as string }, holder = staff[20]!;
    await pool.query(`update public.facilities set auto_missing_days = 1, grace_minutes = 0 where id = $1`, [facilityId]);
    for (let round = 0; round < 10; round++) {
      await pool.query(`update public.custody set returned_at = now() where returned_at is null and asset_id = $1`, [asset.id]);
      await pool.query(`update public.assets set status = 'available' where id = $1`, [asset.id]);
      expect((await act({ pin: holder.pin, qr: asset.qr, source: `src:am${round}` })).ok).toBe(true);
      await pool.query(`update public.custody set due_at = '2020-01-01T00:00:00Z' where returned_at is null and asset_id = $1`, [asset.id]);
      const since = (await one(`select clock_timestamp() as t`)).t;
      const flag = async () => {
        const c = await pool.connect();
        try { await c.query("begin"); await c.query("set local role service_role"); const r = await c.query(`select public.auto_flag_missing(now()) as r`); await c.query("commit"); return r.rows[0].r as { flagged: number }; }
        catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
      };
      const [ret, flagged] = await Promise.all([act({ action: "return", pin: holder.pin, qr: asset.qr, source: `src:amr${round}` }), flag()]);
      const ev = await pool.query(`select type from public.asset_events where asset_id = $1 and type in ('returned', 'missing') and created_at >= $2`, [asset.id, since]);
      expect(ev.rows.length, `round ${round}: exactly one outcome`).toBe(1);
      // `flagged` counts every overdue item in the facility (other tests leave some), so judge this item by its own history.
      expect(ev.rows[0].type, `round ${round}: the return and the flag cannot both win`).toBe(ret.ok ? "returned" : "missing");
      expect(flagged.flagged, `round ${round}`).toBeGreaterThanOrEqual(ret.ok ? 0 : 1);
      const st = (await one(`select status from public.assets where id = $1`, [asset.id])).status;
      expect(st).toBe(ret.ok ? "available" : "missing");
      expect((await one(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [asset.id])).n).toBe(0);
    }
    expect((await one(`select count(*)::int n from public.custody where returned_at < checked_out_at`)).n).toBe(0);
  });
  it("plan limits hold under concurrent asset creation: 20 at once on an Essential facility with 8 of 10 used add exactly 2", async () => {
    const org = (await one(`insert into public.organizations (name) values ('Limit Org') returning id`)).id;
    await pool.query(`insert into public.org_billing (org_id, plan_key, status, pilot_approved_at) values ($1, 'pilot', 'active', now()) on conflict (org_id) do nothing`, [org]); // approved pilot = paid-up access (D-051)
    const fac = (await one(`insert into public.facilities (org_id, name) values ($1, 'Limit Facility') returning id`, [org])).id;
    await pool.query(`insert into public.facility_entitlements (facility_id, org_id, plan_key) values ($1, $2, 'starter')`, [fac, org]);
    const add = (n: number) => pool.query(
      `insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token())`, [org, fac, `Item ${n}`]);
    for (let i = 0; i < 8; i++) await add(i);
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => add(100 + i)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect((await one(`select count(*)::int n from public.assets where facility_id = $1 and status <> 'retired'`, [fac])).n).toBe(10);
  });

  describe("guest staff", () => {
    const owner = "eeeeeeee-0000-4000-8000-0000000000a1";
    let gOrg = "", gFac = "";
    const gAssets: { id: string; qr: string }[] = [];
    let n = 0;
    const asOwner = async <T,>(fn: (c: pg.PoolClient) => Promise<T>) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("select set_config('request.jwt.claim.sub', $1, true)", [owner]);
        await c.query("set local role authenticated");
        const r = await fn(c);
        await c.query("commit");
        return r;
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    };
    async function guest(minutesFrom: number, minutesTo: number, cats = ["test"]) {
      const ref = `G-${"ABCDEFGHJK"[n % 10]}${"23456789"[Math.floor(n / 10) % 8]}${"MNPQRSTU"[Math.floor(n / 80) % 8]}XYZ2`.slice(0, 8);
      n++;
      const pin = String(300000 + n);
      const code = "ABCD2345";
      const r = await asOwner((c) => c.query(
        `select public.guest_register($1, $2, 'temporary', null, $3, $4, now() + ($5 || ' seconds')::interval, now() + ($6 || ' seconds')::interval, 'custom', $7::text[], '{}', null) as r`,
        [gFac, `Race guest ${n}`, ref, hashSetupCode(PEPPER, gOrg, ref, code), String(minutesFrom), String(minutesTo), cats]));
      const staffId = r.rows[0].r.staff_id as string;
      const c = await pool.connect();
      try {
        await c.query("begin"); await c.query("set local role service_role");
        await c.query(`select public.complete_pin_setup($1, $2, $3, $4, 'src:setup')`, [gFac, ref, hashSetupCode(PEPPER, gOrg, ref, code), hashSignIn(PEPPER, gOrg, ref, pin)]);
        await c.query("commit");
      } finally { c.release(); }
      return { staffId, ref, pin };
    }
    const gact = async (g: { ref: string; pin: string }, qr: string, action = "collect") => {
      const c = await pool.connect();
      try {
        await c.query("begin"); await c.query("set local role service_role");
        const r = await c.query(`select public.perform_asset_action($1, $2, $3, $4, 'src:g', $5) as r`,
          [action, g.ref, hashSignIn(PEPPER, gOrg, g.ref, g.pin), randomBytes(8).toString("hex"), qr]);
        await c.query("commit");
        return r.rows[0].r as ActionResult;
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    };

    beforeAll(async () => {
      await pool.query(`insert into auth.users (id, email) values ($1, 'gowner@example.test')`, [owner]);
      gOrg = (await one(`insert into public.organizations (name) values ('Guest Race Org') returning id`)).id;
      await pool.query(`insert into public.org_billing (org_id, plan_key, status, pilot_approved_at) values ($1, 'pilot', 'active', now()) on conflict (org_id) do nothing`, [gOrg]); // approved pilot = paid-up access (D-051)
      await pool.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [owner, gOrg]);
      gFac = (await one(`insert into public.facilities (org_id, name) values ($1, 'Guest Race Facility') returning id`, [gOrg])).id;
      for (let i = 0; i < 12; i++) {
        const r = await one(`insert into public.assets (org_id, facility_id, name, short_code, qr_token, category) values ($1, $2, $3, $4, public._new_qr_token(), 'Test') returning id, qr_token`,
          [gOrg, gFac, `G Asset ${i}`, `GR${String(i).padStart(2, "0")}`]);
        gAssets.push({ id: r.id, qr: r.qr_token });
      }
    });

    it("revoking while the guest is collecting: nothing is collected after the revoke, and the held count is exact", async () => {
      const g = await guest(-5, 3600);
      const collects = gAssets.slice(0, 8).map((a, i) => (async () => { await new Promise((r) => setTimeout(r, i * 3)); return gact(g, a.qr); })());
      const revoke = asOwner((c) => c.query(`select public.guest_revoke($1, 'Race test revoke') as r`, [g.staffId]));
      const [res, rv] = [await Promise.all(collects), await revoke];
      const ok = res.filter((r) => r.ok).length;
      const open = (await one(`select count(*)::int n from public.custody where staff_id = $1 and returned_at is null`, [g.staffId])).n;
      expect(open).toBe(ok);
      expect(res.filter((r) => !r.ok).every((r) => r.code === "access_ended" || r.code === "already_collected")).toBe(true);
      expect(rv.rows[0].r.still_holding).toBeLessThanOrEqual(ok);
      // after everything settles the door is shut, and returning still works
      const late = await gact(g, gAssets[8]!.qr);
      expect(late).toMatchObject({ ok: false, code: "access_ended" });
      for (const a of gAssets.slice(0, 8)) await gact(g, a.qr, "return");
      expect((await one(`select count(*)::int n from public.custody where staff_id = $1 and returned_at is null`, [g.staffId])).n).toBe(0);
    });

    it("access that ends mid-stream: collects succeed, then are refused, and never succeed again", async () => {
      const g = await guest(-5, 3600);
      const c0 = await pool.connect();
      try {
        await c0.query("set session_replication_role = replica");
        await c0.query(`update public.staff_access_periods set expires_at = now() + interval '2 seconds' where staff_id = $1`, [g.staffId]);
        await c0.query("set session_replication_role = origin");
      } finally { c0.release(); }
      const seq: boolean[] = [];
      for (let i = 0; i < 40; i++) {
        const r = await gact(g, gAssets[i % 4]!.qr);
        seq.push(r.ok);
        if (!r.ok && r.code === "access_ended") break;
        if (r.ok) await gact(g, gAssets[i % 4]!.qr, "return");
        await new Promise((res) => setTimeout(res, 150));
      }
      const firstDenied = seq.indexOf(false);
      expect(firstDenied).toBeGreaterThan(0);
      expect(seq.slice(firstDenied).every((x) => !x)).toBe(true);
      const after = await gact(g, gAssets[0]!.qr);
      expect(after).toMatchObject({ ok: false, code: "access_ended" });
    }, 30_000);

    it("a revoked and an active guest racing for one item: only the active one can win", async () => {
      const a = await guest(-5, 3600);
      const b = await guest(-5, 3600);
      await asOwner((c) => c.query(`select public.guest_revoke($1, 'Race test revoke')`, [b.staffId]));
      const res = await Promise.all([gact(a, gAssets[9]!.qr), gact(b, gAssets[9]!.qr), gact(a, gAssets[9]!.qr), gact(b, gAssets[9]!.qr)]);
      expect(res.filter((r) => r.ok)).toHaveLength(1);
      expect((await one(`select staff_id from public.custody where asset_id = $1 and returned_at is null`, [gAssets[9]!.id])).staff_id).toBe(a.staffId);
      await gact(a, gAssets[9]!.qr, "return");
    });

    it("extend and revoke racing: the guest ends up revoked, never half-extended and active", async () => {
      const g = await guest(-5, 3600);
      const later = new Date(Date.now() + 2 * 3600_000).toISOString();
      await Promise.allSettled([
        asOwner((c) => c.query(`select public.guest_extend($1, $2::timestamptz, 'x')`, [g.staffId, later])),
        asOwner((c) => c.query(`select public.guest_revoke($1, 'Race test revoke')`, [g.staffId])),
      ]);
      expect((await one(`select public._staff_access_state($1, clock_timestamp()) s`, [g.staffId])).s).toBe("revoked");
      expect(await gact(g, gAssets[10]!.qr)).toMatchObject({ ok: false, code: "access_ended" });
    });

    it("direct database inserts cannot give a revoked or unauthorised guest equipment", async () => {
      const g = await guest(-5, 3600, ["nothing"]);
      await expect(pool.query(`insert into public.custody (org_id, facility_id, asset_id, staff_id) values ($1, $2, $3, $4)`, [gOrg, gFac, gAssets[11]!.id, g.staffId]))
        .rejects.toThrow(/does not allow them to hold/);
    });
  });

  describe("dock allocation", () => {
    const owner = "eeeeeeee-0000-4000-8000-0000000000b1";
    let dOrg = "", dFac = "", dKiosk = "", poolId = "";
    const dPhones: { id: string; qr: string }[] = [];
    const dStaff: { id: string; ref: string; pin: string }[] = [];
    const asOwner = async <T,>(fn: (c: pg.PoolClient) => Promise<T>) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("select set_config('request.jwt.claim.sub', $1, true)", [owner]);
        await c.query("set local role authenticated");
        const r = await fn(c);
        await c.query("commit");
        return r;
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    };
    const dact = async (s: { ref: string; pin: string }, action: string, o: { qr?: string; key?: string } = {}) => {
      const c = await pool.connect();
      try {
        await c.query("begin"); await c.query("set local role service_role");
        const r = await c.query(`select public.perform_asset_action($1, $2, $3, $4, $5, $6, $7::uuid) as r`,
          [action, s.ref, hashSignIn(PEPPER, dOrg, s.ref, s.pin), o.key ?? randomBytes(8).toString("hex"), `src:${s.ref}`, o.qr ?? null, o.qr ? null : dKiosk]);
        await c.query("commit");
        return r.rows[0].r as ActionResult & { reservation_id?: string; asset?: { id: string } };
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    };

    beforeAll(async () => {
      await pool.query(`insert into auth.users (id, email) values ($1, 'downer@example.test')`, [owner]);
      dOrg = (await one(`insert into public.organizations (name) values ('Dock Race Org') returning id`)).id;
      await pool.query(`insert into public.org_billing (org_id, plan_key, status, pilot_approved_at) values ($1, 'pilot', 'active', now()) on conflict (org_id) do nothing`, [dOrg]); // approved pilot = paid-up access (D-051)
      await pool.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [owner, dOrg]);
      dFac = (await one(`insert into public.facilities (org_id, name) values ($1, 'Dock Race Facility') returning id`, [dOrg])).id;
      dKiosk = (await one(`insert into public.kiosks (org_id, facility_id, name, token_hash, enrolled_at) values ($1, $2, 'Race tablet', $3, now()) returning id`, [dOrg, dFac, randomBytes(32).toString("hex")])).id;
      const roles = (await asOwner((c) => c.query(`select public.dock_roles_list($1) as r`, [dFac]))).rows[0].r as { id: string; key: string }[];
      const pca = roles.find((r) => r.key === "pca")!.id;
      poolId = (await asOwner((c) => c.query(`select public.dock_pool_save($1, null, 'Race pool', false, $2::uuid[], null, true) as r`, [dFac, [pca]]))).rows[0].r.id;
      for (let i = 0; i < 3; i++) {
        const id = (await asOwner((c) => c.query(`select public.dock_phone_add($1, $2, null, $3, null) as r`, [dFac, `Race phone ${i}`, `RP${i}`]))).rows[0].r.id as string;
        await asOwner((c) => c.query(`select public.dock_allocation_set($1, 'pool', $2, null, '{}', '{}', 'race') as r`, [id, poolId]));
        dPhones.push({ id, qr: (await one(`select qr_token from public.assets where id = $1`, [id])).qr_token });
      }
      for (let i = 0; i < 10; i++) {
        const pin = String(500000 + i), ref = `dr-${i}`;
        const person = await one(`insert into public.people (org_id, employee_ref, credential_state, pin_hash, pin_set_at) values ($1, $2, 'active', $3, now()) returning id`, [dOrg, ref, hashSignIn(PEPPER, dOrg, ref, pin)]);
        const s = await one(`insert into public.staff (org_id, facility_id, display_name, person_id) values ($1, $2, $3, $4) returning id`, [dOrg, dFac, `Race staff ${i}`, person.id]);
        await asOwner((c) => c.query(`select public.dock_staff_role_assign($1, $2, 'primary', null, null)`, [s.id, pca]));
        dStaff.push({ id: s.id, ref, pin });
      }
    }, 60_000);

    it("ten people ask for a phone at once with three in the pool: exactly three succeed, each with a different phone", async () => {
      const res = await Promise.all(dStaff.map((s) => dact(s, "reserve_phone")));
      const won = res.filter((r) => r.ok);
      expect(won).toHaveLength(3);
      expect(new Set(won.map((r) => r.asset!.id)).size).toBe(3);
      expect(res.filter((r) => !r.ok).every((r) => r.code === "no_phone_available" || r.code === "busy")).toBe(true);
      expect((await one(`select count(*)::int n from public.equipment_reservations where status = 'reserved' and facility_id = $1`, [dFac])).n).toBe(3);
    }, 30_000);

    it("a reserved phone cannot be collected by a QR scan from anyone else, even under a burst", async () => {
      const held = (await pool.query(`select r.asset_id, r.staff_id from public.equipment_reservations r where r.status = 'reserved' and r.facility_id = $1`, [dFac])).rows;
      const target = held[0]!;
      const phoneQr = dPhones.find((p) => p.id === target.asset_id)!.qr;
      const others = dStaff.filter((s) => s.id !== target.staff_id);
      const res = await Promise.all(others.map((s) => dact(s, "collect", { qr: phoneQr })));
      expect(res.filter((r) => r.ok)).toHaveLength(0);
      expect((await one(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [target.asset_id])).n).toBe(0);
      const owner1 = dStaff.find((s) => s.id === target.staff_id)!;
      const mine = await dact(owner1, "collect", { qr: phoneQr });
      expect(mine, JSON.stringify(mine)).toMatchObject({ ok: true });
      expect((await one(`select status from public.equipment_reservations where staff_id = $1 and asset_id = $2 order by created_at desc limit 1`, [target.staff_id, target.asset_id])).status).toBe("consumed");
    }, 30_000);

    it("the same request repeated twenty times at once creates one reservation", async () => {
      await pool.query(`update public.equipment_reservations set status = 'cancelled', closed_at = now() where status = 'reserved' and facility_id = $1`, [dFac]);
      const s = dStaff[9]!;
      // Start clean: an earlier test lets one randomly chosen person keep the phone they collected; if that was this person,
      // "already holding" would be the correct answer and the test would fail by chance (seen once in CI).
      await pool.query(`update public.assets set status = 'available' where id in (select asset_id from public.custody where staff_id = $1 and returned_at is null)`, [s.id]);
      await pool.query(`update public.custody set returned_at = now() where staff_id = $1 and returned_at is null`, [s.id]);
      const key = "dock-idem-" + randomBytes(6).toString("hex");
      const out = await Promise.all(Array.from({ length: 20 }, () => dact(s, "reserve_phone", { key })));
      expect(out.every((r) => r.ok), JSON.stringify(out.filter((r) => !r.ok))).toBe(true);
      expect(new Set(out.map((r) => r.reservation_id)).size).toBe(1);
      expect((await one(`select count(*)::int n from public.equipment_reservations where staff_id = $1 and status = 'reserved'`, [s.id])).n).toBe(1);
    }, 30_000);

    it("expiry racing a collect: the phone ends up with exactly one outcome, never both a live claim and custody for different people", async () => {
      await pool.query(`update public.equipment_reservations set status = 'cancelled', closed_at = now() where status = 'reserved' and facility_id = $1`, [dFac]);
      await pool.query(`update public.assets set status = 'available' where facility_id = $1 and id in (select asset_id from public.custody where returned_at is null)`, [dFac]);
      await pool.query(`update public.custody set returned_at = now() where returned_at is null and org_id = $1`, [dOrg]);
      const a = dStaff[0]!, b = dStaff[1]!;
      const first = await dact(a, "reserve_phone");
      expect(first.ok).toBe(true);
      const asset = dPhones.find((p) => p.id === first.asset!.id)!;
      const res = await Promise.all([dact(b, "collect", { qr: asset.qr }), dact(a, "collect", { qr: asset.qr }), dact(b, "reserve_phone"), dact(a, "collect", { qr: asset.qr })]);
      expect(res.filter((r) => r.ok && r.action === "collect").length).toBeLessThanOrEqual(1);
      const open = (await pool.query(`select staff_id from public.custody where asset_id = $1 and returned_at is null`, [asset.id])).rows;
      expect(open.length).toBeLessThanOrEqual(1);
      const live = (await pool.query(`select staff_id from public.equipment_reservations where asset_id = $1 and status = 'reserved'`, [asset.id])).rows;
      expect(live.length).toBeLessThanOrEqual(1);
      expect(open.length + live.filter((l) => !open.some((o) => o.staff_id === l.staff_id)).length).toBeLessThanOrEqual(1);
    }, 30_000);

    describe("dock controller and hardware safety", () => {
      const svc = async (sql: string, p: unknown[]) => {
        const c = await pool.connect();
        try {
          await c.query("begin"); await c.query("set local role service_role");
          const r = await c.query(`select ${sql} as r`, p);
          await c.query("commit");
          return r.rows[0].r as Record<string, unknown>;
        } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
      };
      const sha = (x: string) => createHash("sha256").update(x).digest("hex");
      let dockId = "", ctl: { id: string; secret: string } = { id: "", secret: "" };

      beforeAll(async () => {
        dockId = (await asOwner((c) => c.query(`select public.dock_create($1, 'Controller race dock', 4, 'android') as r`, [dFac]))).rows[0].r.id;
        const ph = (await asOwner((c) => c.query(`select public.dock_phone_add($1, 'Controller race phone', null, 'CR1', null) as r`, [dFac]))).rows[0].r.id as string;
        await asOwner((c) => c.query(`select public.dock_phone_set_type($1, 'android')`, [ph]));
        await asOwner((c) => c.query(`select public.dock_assign_bay($1, 1, $2)`, [dockId, ph]));
        (ctl as Record<string, unknown>).phone = ph;
      });

      it("two managers registering a controller for the same dock at once: exactly one succeeds, and the dock is secured", async () => {
        const res = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => asOwner((c) => c.query(`select public.dock_controller_register($1, $2) as r`, [dockId, `Racer ${i}`]))));
        const won = res.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<pg.QueryResult>[];
        expect(won.length).toBe(1);
        ctl = { ...ctl, id: won[0]!.value.rows[0].r.id, secret: won[0]!.value.rows[0].r.secret };
        expect((await one(`select count(*)::int n from public.dock_controllers where dock_id = $1 and revoked_at is null`, [dockId])).n).toBe(1);
        expect((await one(`select secured_at is not null v from public.docks where id = $1`, [dockId])).v).toBe(true);
      });

      it("the same message counter sent twenty times at once is accepted once; a lower counter is refused", async () => {
        const phone = (ctl as unknown as { phone: string }).phone;
        const st = JSON.stringify({ present: true, door_closed: true, lock_ok: true, dock_online: true, hardware_fault: false, compartment_available: true });
        const res = await Promise.all(Array.from({ length: 20 }, () => svc(`public.dock_ctl_report_state($1, $2, 7, $3, $4::jsonb)`, [ctl.id, sha(ctl.secret), phone, st])));
        expect(res.filter((r) => r.ok === true).length).toBe(1);
        expect(res.filter((r) => r.code === "device_not_authorised").length).toBe(19);
        expect((await svc(`public.dock_ctl_report_state($1, $2, 3, $3, $4::jsonb)`, [ctl.id, sha(ctl.secret), phone, st])).code).toBe("device_not_authorised");
        expect((await one(`select last_counter from public.dock_controllers where id = $1`, [ctl.id])).last_counter).toBe("7");
      });

      it("revoking racing a report: after the revoke nothing is accepted, and the dock stays secured", async () => {
        const phone = (ctl as unknown as { phone: string }).phone;
        const st = JSON.stringify({ present: true });
        const results = await Promise.allSettled([
          asOwner((c) => c.query(`select public.dock_controller_revoke($1, 'race') as r`, [ctl.id])),
          ...Array.from({ length: 8 }, (_, i) => svc(`public.dock_ctl_report_state($1, $2, $3, $4, $5::jsonb)`, [ctl.id, sha(ctl.secret), 100 + i, phone, st])),
        ]);
        expect(results[0]!.status).toBe("fulfilled");
        for (let i = 0; i < 3; i++) expect((await svc(`public.dock_ctl_report_state($1, $2, $3, $4, $5::jsonb)`, [ctl.id, sha(ctl.secret), 500 + i, phone, st])).code).toBe("device_not_authorised");
        expect((await one(`select public._asset_secured($1) v`, [phone])).v).toBe(true);
      });

      it("two handset types racing into one software-only dock: at most one type ever ends up there", async () => {
        const g = (await asOwner((c) => c.query(`select public.dock_create($1, 'Race generic dock', 6) as r`, [dFac]))).rows[0].r.id as string;
        const mk = async (name: string, ext: string, type: string) => {
          const id = (await asOwner((c) => c.query(`select public.dock_phone_add($1, $2, null, $3, null) as r`, [dFac, name, ext]))).rows[0].r.id as string;
          await asOwner((c) => c.query(`select public.dock_phone_set_type($1, $2)`, [id, type]));
          return id;
        };
        const phones = [await mk("Mix D1", "MX1", "dect"), await mk("Mix D2", "MX2", "dect"), await mk("Mix A1", "MX3", "android"), await mk("Mix A2", "MX4", "android")];
        await Promise.allSettled(phones.map((id, i) => asOwner((c) => c.query(`select public.dock_assign_bay($1, $2, $3)`, [g, i + 1, id]))));
        const types = (await pool.query(`select distinct a.handset_type from public.dock_bays b join public.assets a on a.id = b.asset_id where b.dock_id = $1`, [g])).rows;
        expect(types.length).toBe(1);
      });
    });
  });
});
