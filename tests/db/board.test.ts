import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, seedSql, withRole, type Fixtures } from "./helpers";
import { isOverdue } from "@/lib/time";

let db: PGlite;
let f: Fixtures;

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });

const board = (id: string) => withRole(db, "authenticated", f.a.userId, async (tx) =>
  (await tx.query<{ display_status: string; status: string; holder_name: string | null; checked_out_local: string | null; timezone: string }>(
    `select display_status, status, holder_name, checked_out_local, timezone from public.asset_board where id = $1`, [id])).rows[0]!);

/** Pretend the item was collected at `iso`: the due time was fixed at collection, so it moves with it (facility's hours rule). */
const setOut = (id: string, iso: string) =>
  db.query(`update public.custody c set checked_out_at = $2::timestamptz, due_at = $2::timestamptz + make_interval(hours => f.overdue_hours)
              from public.facilities f where f.id = c.facility_id and c.asset_id = $1 and c.returned_at is null`, [id, iso]);

describe("10. overdue respects the facility threshold and time zone", () => {
  const asset = () => f.a.assets[0]!;
  const now = () => new Date();
  const hoursAgo = (h: number) => new Date(now().getTime() - h * 3_600_000).toISOString();

  beforeAll(async () => {
    const r = await act(db, { action: "collect", pin: f.a.staff[0]!.pin, facilityId: f.a.facilityId, qr: asset().qr });
    expect(r.ok).toBe(true);
  });

  it("default 12h threshold: 11h out is checked out, 13h out is overdue; holder is shown to managers", async () => {
    await setOut(asset().id, hoursAgo(11));
    expect(await board(asset().id)).toMatchObject({ display_status: "checked_out", status: "checked_out", holder_name: f.a.staff[0]!.name });
    await setOut(asset().id, hoursAgo(13));
    expect(await board(asset().id)).toMatchObject({ display_status: "overdue", status: "checked_out" });
  });

  it("the due time is fixed when the item is collected: changing the facility threshold afterwards does not move it", async () => {
    await setOut(asset().id, hoursAgo(5));              // due in 7 hours under the 12 h rule
    await db.query(`update public.facilities set overdue_hours = 4 where id = $1`, [f.a.facilityId]);
    expect((await board(asset().id)).display_status).toBe("checked_out");
    await db.query(`update public.facilities set overdue_hours = 12 where id = $1`, [f.a.facilityId]);
  });

  it("boundary: exactly at the threshold is not overdue; one second past is", async () => {
    const sql = `select public.asset_display_status('checked_out', '2026-12-01T00:00:00Z', 12, $1::timestamptz) as s`;
    expect((await db.query<{ s: string }>(sql, ["2026-12-01T12:00:00Z"])).rows[0]!.s).toBe("checked_out");
    expect((await db.query<{ s: string }>(sql, ["2026-12-01T12:00:01Z"])).rows[0]!.s).toBe("overdue");
    expect(isOverdue("2026-12-01T00:00:00Z", 12, new Date("2026-12-01T12:00:00Z"))).toBe(false);
    expect(isOverdue("2026-12-01T00:00:00Z", 12, new Date("2026-12-01T12:00:01Z"))).toBe(true);
  });

  it("only checked-out items can be overdue; faulty and retired keep their status", async () => {
    const q = (s: string) => db.query<{ s: string }>(
      `select public.asset_display_status($1, '2020-01-01T00:00:00Z', 12, now()) as s`, [s]).then((r) => r.rows[0]!.s);
    expect(await q("faulty")).toBe("faulty");
    expect(await q("retired")).toBe("retired");
    expect(await q("available")).toBe("available");
  });

  it("local time follows the facility zone, including daylight saving", async () => {
    await setOut(asset().id, "2026-12-01T13:30:00Z"); // AEDT, UTC+11 -> 00:30 next day
    expect((await board(asset().id)).checked_out_local).toBe("02 Dec 2026, 00:30");
    await setOut(asset().id, "2026-06-01T13:30:00Z"); // AEST, UTC+10 -> 23:30 same day
    expect((await board(asset().id)).checked_out_local).toBe("01 Jun 2026, 23:30");
    await db.query(`update public.facilities set timezone = 'Australia/Perth' where id = $1`, [f.a.facilityId]);
    const perth = await board(asset().id);
    expect(perth).toMatchObject({ checked_out_local: "01 Jun 2026, 21:30", timezone: "Australia/Perth" });
    await db.query(`update public.facilities set timezone = 'Australia/Melbourne' where id = $1`, [f.a.facilityId]);
  });

  it("the stored timestamp stays in UTC regardless of facility zone", async () => {
    await setOut(asset().id, "2026-12-01T13:30:00Z");
    const r = await db.query<{ iso: string }>(
      `select to_char(checked_out_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as iso from public.custody where asset_id = $1 and returned_at is null`, [asset().id]);
    expect(r.rows[0]!.iso).toBe("2026-12-01T13:30");
  });
});

describe("board statuses", () => {
  it("shows available, faulty and retired correctly with no holder", async () => {
    const [, radio, key] = f.a.assets;
    await act(db, { action: "report_fault", pin: f.a.staff[1]!.pin, facilityId: f.a.facilityId, qr: radio!.qr });
    await withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.manager_asset_action($1, 'retire')`, [key!.id]));
    expect(await board(radio!.id)).toMatchObject({ display_status: "faulty", holder_name: null });
    expect(await board(key!.id)).toMatchObject({ display_status: "retired", holder_name: null });
  });
});

describe("seed.sql", () => {
  it("loads cleanly on a fresh database, is fictional, and its staff PINs verify against the dev pepper", async () => {
    const seedDb = await createDb();   // the seed guard refuses databases that already hold organisations
    await seedDb.exec(`set assettap.allow_seed = 'yes'`);
    await seedDb.exec(seedSql());
    const orgs = await seedDb.query<{ name: string }>(`select name from public.organizations where name = 'Demo Care Group'`);
    expect(orgs.rows).toHaveLength(1);
    const fac = (await seedDb.query<{ id: string }>(`select id from public.facilities where name = 'Wattle House'`)).rows[0]!.id;
    const staff = await seedDb.query<{ display_name: string }>(`select display_name from public.staff where facility_id = $1 order by display_name`, [fac]);
    expect(staff.rows.map((s) => s.display_name)).toEqual(["Alex Demo", "Jo Placeholder", "Sam Sample"]);
    const asset = (await seedDb.query<{ qr_token: string }>(`select qr_token from public.assets where short_code = 'WPH001'`)).rows[0]!;

    const { createHmac } = await import("node:crypto");
    const org = (await seedDb.query<{ org_id: string }>(`select org_id from public.facilities where id = $1`, [fac])).rows[0]!.org_id;
    const hash = createHmac("sha256", "dev-only-pepper-not-a-secret").update(`pin:v1:${org}:alex-demo:111111`).digest("hex");
    const r = await seedDb.query<{ r: { ok: boolean; staff_name: string } }>(
      `select public.perform_asset_action('lookup', 'alex-demo', $1, 'seed-check-key', 'src:t', $2) as r`, [hash, asset.qr_token]);
    expect(r.rows[0]!.r).toMatchObject({ ok: true, staff_name: "Alex Demo" });
    await seedDb.close();
  });
});
