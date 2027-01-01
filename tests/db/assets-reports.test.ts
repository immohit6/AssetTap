import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

const mgr = (fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>, org: Org = a) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
type Bulk = { created: number; skipped: number };
const bulk = async (rows: unknown, org: Org = a, as: Org = a) =>
  withRole(db, "authenticated", as.userId, async (tx) =>
    (await tx.query<{ r: Bulk }>(`select public.create_assets_bulk($1, $2::jsonb) as r`, [org.facilityId, JSON.stringify(rows)])).rows[0]!.r);

describe("create_assets_bulk (equipment import)", () => {
  it("creates items with their own labels and history, and audits one summary", async () => {
    const r = await bulk([{ name: "Ward phone 7", category: "Phone" }, { name: "Radio 7", category: "Radio" }, { name: "Spare key", category: "" }]);
    expect(r).toEqual({ created: 3, skipped: 0 });
    const rows = (await db.query<{ name: string; short_code: string; qr: number; ev: number }>(
      `select a.name, a.short_code, char_length(a.qr_token) qr,
              (select count(*)::int from public.asset_events e where e.asset_id = a.id and e.type = 'created' and e.actor_user_id is not null) ev
         from public.assets a where a.facility_id = $1 and a.name in ('Ward phone 7', 'Radio 7', 'Spare key') order by a.name`, [a.facilityId])).rows;
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((x) => x.short_code)).size).toBe(3);
    for (const x of rows) { expect(x.short_code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/); expect(x.qr).toBeGreaterThanOrEqual(32); expect(x.ev).toBe(1); }
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'assets_bulk_imported' order by created_at desc limit 1`);
    expect(log.rows[0]!.detail).toBe("3 added, 0 skipped");
  });

  it("uploading the same file again is safe: same name and category (any letter case) is skipped, a retired twin does not block", async () => {
    const r = await bulk([{ name: "WARD PHONE 7", category: "phone" }, { name: "Ward phone 7", category: "Tablet" }, { name: "Radio 7", category: "Radio" }]);
    expect(r).toEqual({ created: 1, skipped: 2 });                       // only the Tablet twin is new
    await db.query(`update public.assets set status = 'retired' where facility_id = $1 and name = 'Radio 7'`, [a.facilityId]);
    expect(await bulk([{ name: "Radio 7", category: "Radio" }])).toEqual({ created: 1, skipped: 0 });
  });

  it("rejects empty, oversized and malformed payloads and bad values, creating nothing", async () => {
    const before = (await db.query<{ n: number }>(`select count(*)::int n from public.assets`)).rows[0]!.n;
    await expect(bulk([])).rejects.toThrow(/between 1 and 500/);
    await expect(bulk(Array.from({ length: 501 }, (_, i) => ({ name: `X${i}`, category: "" })))).rejects.toThrow(/between 1 and 500/);
    await expect(bulk({ name: "not an array" })).rejects.toThrow(/between 1 and 500/);
    await expect(bulk([{ name: "ok one", category: "" }, { name: "", category: "" }])).rejects.toThrow(/Invalid item name/);
    await expect(bulk([{ name: "x".repeat(121), category: "" }])).rejects.toThrow(/Invalid item name/);
    await expect(bulk([{ name: "ok", category: "c".repeat(61) }])).rejects.toThrow(/Invalid category/);
    await expect(bulk([{ name: "bad\u0007name", category: "" }])).rejects.toThrow(/Invalid characters/);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.assets`)).rows[0]!.n).toBe(before);   // all or nothing
  });

  it("scales to the 500 limit in one call", async () => {
    expect(await bulk(Array.from({ length: 500 }, (_, i) => ({ name: `Bulk item ${i}`, category: i % 2 ? "Phone" : "Radio" })))).toEqual({ created: 500, skipped: 0 });
  });

  it("only people who manage assets in the organisation can import", async () => {
    await expect(bulk([{ name: "Intruder", category: "" }], a, f.b)).rejects.toThrow(/Not authorised/);
    for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.create_assets_bulk(uuid,jsonb)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });
});

describe("paging and searching at 5,000 items", () => {
  beforeAll(async () => {
    await db.query(
      `insert into public.assets (org_id, facility_id, name, category, short_code, qr_token)
       select $1, $2, 'Scale item ' || lpad(g::text, 5, '0'), case when g % 3 = 0 then 'Phone' when g % 3 = 1 then 'Radio' else 'Key' end,
              'S' || lpad(g::text, 5, '0'), public._new_qr_token()
         from generate_series(1, 5000) g`, [a.orgId, a.facilityId]);
  });

  const page = (n: number, size = 50, where = "") => mgr((q) => q(
    `select id, name from public.asset_board where facility_id = '${a.facilityId}' ${where} order by lower(name), id limit ${size} offset ${(n - 1) * size}`)) as Promise<{ id: string; name: string }[]>;

  it("every page is the right size, in order, with no repeats or gaps across all pages", async () => {
    const total = ((await mgr((q) => q(`select count(*)::int n from public.asset_board where facility_id = '${a.facilityId}'`))) as { n: number }[])[0]!.n;
    expect(total).toBeGreaterThanOrEqual(5000);
    const seen = new Set<string>();
    let previous = "";
    for (let n = 1; n <= Math.ceil(total / 500); n++) {
      const rows = await page(n, 500);
      for (const r of rows) { expect(seen.has(r.id)).toBe(false); seen.add(r.id); expect(r.name.toLowerCase() >= previous).toBe(true); previous = r.name.toLowerCase(); }
    }
    expect(seen.size).toBe(total);
  });

  it("search narrows the results and stays fast", async () => {
    const t0 = Date.now();
    const hits = await page(1, 50, `and (name ilike '%item 00420%' or short_code ilike '%S00420%')`);
    expect(hits.map((h) => h.name)).toEqual(["Scale item 00420"]);
    const phones = await page(1, 50, `and category = 'Phone'`);
    expect(phones).toHaveLength(50);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("the indexes for ordering and status filters exist", async () => {
    const r = await db.query<{ indexname: string }>(`select indexname from pg_indexes where schemaname = 'public' and tablename = 'assets'`);
    expect(r.rows.map((x) => x.indexname)).toEqual(expect.arrayContaining(["assets_facility_name_idx", "assets_facility_status_idx"]));
  });
});

describe("utilisation report", () => {
  // Melbourne in June is UTC+10, so local 10 June runs from 2026-06-09T14:00Z.
  const FROM = "2026-06-09T14:00:00Z", TO = "2026-06-11T14:00:00Z";
  const report = async (from = FROM, to = TO, org: Org = a, as: Org = a) => (await withRole(db, "authenticated", as.userId, async (tx) =>
    (await tx.query<{ r: { timezone: string; by_asset: { name: string; category: string; collections: number; hours_out: number; last_collected_at: string | null }[]; by_day: { day: string; collections: number; hours_out: number }[]; by_shift: { shift: string; collections: number }[] } }>(
      `select public.utilisation_report($1, $2::timestamptz, $3::timestamptz) as r`, [org.facilityId, from, to])).rows[0]!.r));
  const mk = async (name: string, category: string) => (await db.query<{ id: string }>(
    `insert into public.assets (org_id, facility_id, name, category, short_code, qr_token) values ($1, $2, $3, $4, upper(substr(md5($3), 1, 6)), public._new_qr_token()) returning id`, [a.orgId, a.facilityId, name, category])).rows[0]!.id;
  const staff = () => a.staff[0]!.id;
  const out = async (asset: string, from: string, to: string | null, collected = true) => {
    await db.query(`insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, returned_at) values ($1, $2, $3, $4, $5, $6)`, [a.orgId, a.facilityId, asset, staff(), from, to]);
    if (collected) await db.query(`insert into public.asset_events (org_id, facility_id, asset_id, staff_id, type, created_at) values ($1, $2, $3, $4, 'collected', $5)`, [a.orgId, a.facilityId, asset, staff(), from]);
  };
  let P = "", R = "", X = "";
  beforeAll(async () => {
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_facility_rules($1, 'hours', 12, 0, $2::jsonb)`, [a.facilityId, JSON.stringify([{ name: "Day", start: "07:00", end: "15:00" }, { name: "Evening", start: "15:00", end: "23:00" }, { name: "Night", start: "23:00", end: "07:00" }])]));
    await db.query(`update public.facilities set timezone = 'Australia/Melbourne' where id = $1`, [a.facilityId]);
    P = await mk("RPT Phone", "Phone"); R = await mk("RPT Radio", "Radio"); X = await mk("RPT Extra", "Phone"); await mk("RPT Idle key", "Key");
    await out(P, "2026-06-10T00:00:00Z", "2026-06-10T06:00:00Z");               // 10:00-16:00 local on the 10th: Day shift, 6 h
    await out(P, "2026-06-11T12:00:00Z", "2026-06-11T18:00:00Z");               // 22:00 local on the 11th: Evening; only 2 h fall inside the window
    await out(R, "2026-06-09T00:00:00Z", "2026-06-10T00:00:00Z", false);         // collected before the window; 10 h of it are inside
    await out(X, "2026-06-10T17:00:00Z", "2026-06-10T18:00:00Z");               // 03:00 local on the 11th: Night shift, 1 h
  });
  const by = (r: Awaited<ReturnType<typeof report>>, name: string) => r.by_asset.find((x) => x.name === name)!;

  it("counts collections and clips hours to the window", async () => {
    const r = await report();
    expect(by(r, "RPT Phone")).toMatchObject({ collections: 2, hours_out: 8 });
    expect(by(r, "RPT Radio")).toMatchObject({ collections: 0, hours_out: 10 });
    expect(by(r, "RPT Extra")).toMatchObject({ collections: 1, hours_out: 1 });
    expect(by(r, "RPT Idle key")).toMatchObject({ collections: 0, hours_out: 0, last_collected_at: null });
    expect(new Date(by(r, "RPT Phone").last_collected_at!).toISOString()).toBe("2026-06-11T12:00:00.000Z");
  });

  it("idle equipment is the items with no collections and no hours", async () => {
    const idle = (await report()).by_asset.filter((x) => x.collections === 0 && x.hours_out === 0).map((x) => x.name);
    expect(idle).toContain("RPT Idle key");
    expect(idle).not.toContain("RPT Radio");          // out all night is not idle
  });

  it("splits by local calendar day, with hours falling on the day they happened", async () => {
    const days = Object.fromEntries((await report()).by_day.map((d) => [d.day, d]));
    expect(Object.keys(days)).toEqual(["2026-06-10", "2026-06-11"]);
    expect(days["2026-06-10"]).toMatchObject({ collections: 1, hours_out: 16 });   // phone 6 + radio 10
    expect(days["2026-06-11"]).toMatchObject({ collections: 2, hours_out: 3 });    // phone 2 (22:00-24:00) + extra 1
  });

  it("splits collections by the shift they happened in, and falls back to 'No shift'", async () => {
    const shifts = Object.fromEntries((await report()).by_shift.map((s) => [s.shift, s.collections]));
    expect(shifts).toMatchObject({ Day: 1, Evening: 1, Night: 1 });
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_facility_rules($1, 'hours', 12, 0, $2::jsonb)`, [a.facilityId, JSON.stringify([{ name: "Day", start: "07:00", end: "15:00" }])]));
    const only = Object.fromEntries((await report()).by_shift.map((s) => [s.shift, s.collections]));
    expect(only).toMatchObject({ Day: 1, "No shift": 2 });
  });

  it("a hand-over is not counted as a second collection", async () => {
    const asset = a.assets[0]!;
    await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset.qr, key: newKey() });
    await act(db, { action: "offer_transfer", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset.qr, key: newKey(), toRef: a.staff[1]!.ref });
    await act(db, { action: "accept_transfer", pin: a.staff[1]!.pin, facilityId: a.facilityId, qr: asset.qr, key: newKey() });
    // A window around now (the collection above happens now). It used a fixed 2026 window, which stopped covering now on 1 Jan 2027.
    const day = 86_400_000;
    const r = await report(new Date(Date.now() - 300 * day).toISOString(), new Date(Date.now() + day).toISOString());
    expect(r.by_asset.find((x) => x.name === "Phone A")!.collections).toBe(1);
  });

  it("refuses bad ranges, other organisations and non-members", async () => {
    await expect(report(TO, FROM)).rejects.toThrow(/up to 400 days/);
    await expect(report("2025-01-01T00:00:00Z", "2026-12-01T00:00:00Z")).rejects.toThrow(/up to 400 days/);
    await expect(report(FROM, TO, a, f.b)).rejects.toThrow(/Not authorised/);
    for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.utilisation_report(uuid,timestamptz,timestamptz)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });
});
