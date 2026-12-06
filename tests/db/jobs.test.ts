import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
let fac2 = "";
const U = {
  tech: "eeeeeeee-0000-4000-8000-0000000000f1",
  tech2: "eeeeeeee-0000-4000-8000-0000000000f2",
  techFar: "eeeeeeee-0000-4000-8000-0000000000f3",   // technician granted only the second facility
  coord: "eeeeeeee-0000-4000-8000-0000000000f4",
  auditor: "eeeeeeee-0000-4000-8000-0000000000f5",
  viewer: "eeeeeeee-0000-4000-8000-0000000000f6",
};
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const as = <T,>(user: string, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const svc = <T,>(fn: (q: Q) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const staff = () => a.staff[0]!;
const reportFault = async (asset: Org["assets"][number], note = "Screen cracked") => {
  const r = await act(db, { action: "report_fault", pin: staff().pin, facilityId: a.facilityId, qr: asset.qr, note });
  expect(r.ok).toBe(true);
};
const jobFor = async (assetId: string, kind = "repair") =>
  (await db.query<{ id: string; status: string; assigned_to: string | null }>(`select id, status, assigned_to from public.jobs where asset_id = $1 and kind = $2 order by created_at desc limit 1`, [assetId, kind])).rows[0];
const list = async (user: string, scope = "active") => (await as(user, (q) => q(`select public.list_jobs($1, $2) as l`, [a.facilityId, scope])))[0]!.l as Record<string, unknown>[];
const assetStatus = async (id: string) => (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [id])).rows[0]!.status;
const jobEvents = async (id: string) => (await db.query<{ type: string }>(`select type from public.job_events where job_id = $1 order by id`, [id])).rows.map((r) => r.type);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  fac2 = (await as(a.userId, (q) => q(`select public.create_facility($1, 'Second Site', 'Australia/Perth') as id`, [a.orgId])))[0]!.id as string;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.tech, "maintenance_technician"); await role(U.tech2, "maintenance_technician"); await role(U.techFar, "maintenance_technician");
  await role(U.coord, "maintenance_coordinator"); await role(U.auditor, "auditor"); await role(U.viewer, "viewer");
  const grant = (u: string, fac: string) => db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [u, a.orgId, fac]);
  for (const u of [U.tech, U.tech2, U.coord, U.auditor, U.viewer]) await grant(u, a.facilityId);
  await grant(U.techFar, fac2);
});
afterAll(async () => { await db.close(); });

describe("what a technician can and cannot reach", () => {
  it("sees no staff, people, audit log, items or custody, and cannot call manager functions", async () => {
    await as(U.tech, async (q) => {
      expect(await q(`select id, display_name from public.staff`)).toHaveLength(0);
      expect(await q(`select * from public.assets`)).toHaveLength(0);
      expect(await q(`select * from public.custody`)).toHaveLength(0);
      expect(await q(`select * from public.audit_log`)).toHaveLength(0);
      expect(await q(`select * from public.asset_events`)).toHaveLength(0);
      expect(await q(`select id from public.facilities`)).toHaveLength(1);
    });
    await expect(as(U.tech, (q) => q(`select * from public.people`))).rejects.toThrow(/permission denied/);
    await expect(as(U.tech, (q) => q(`select public.manager_asset_action($1, 'retire')`, [a.assets[0]!.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.tech, (q) => q(`select public.create_asset($1, 'x', '')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.tech, (q) => q(`select public.create_staff($1, 'x', 'ref-x', 'abc')`, [a.facilityId]))).rejects.toThrow();
    await expect(as(U.tech, (q) => q(`select public.create_job($1, 'other', 'x')`, [a.assets[0]!.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.tech, (q) => q(`select public.create_maintenance_plan($1, 'x', 5, '[]'::jsonb, false, null)`, [a.assets[0]!.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.tech, (q) => q(`select public.move_asset($1, $2)`, [a.assets[0]!.id, fac2]))).rejects.toThrow(/Not authorised/);
  });
  it("cannot touch jobs at another facility or in another organisation", async () => {
    await reportFault(a.assets[0]!);
    const j = (await jobFor(a.assets[0]!.id))!;
    await expect(as(U.techFar, (q) => q(`select public.list_jobs($1, 'active')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.techFar, (q) => q(`select public.receive_job($1)`, [j.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.techFar, (q) => q(`select public.job_detail($1)`, [j.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(b.userId, (q) => q(`select public.receive_job($1)`, [j.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(b.userId, (q) => q(`select public.job_detail($1)`, [j.id]))).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.list_jobs($1, 'active')`, [a.facilityId]))).rejects.toThrow(/permission denied/i);
    expect(await as(U.techFar, (q) => q(`select * from public.jobs`))).toHaveLength(0);
  });
});

describe("a reported fault becomes a repair job, and a technician completes it", () => {
  it("is raised once, listed without any staff details, received by one technician, completed once", async () => {
    const asset = a.assets[1]!;
    await reportFault(asset, "Battery swollen");
    const j = (await jobFor(asset.id))!;
    expect(j.status).toBe("open");
    expect(await jobEvents(j.id)).toEqual(["created"]);
    const rows = await list(U.tech);
    const mine = rows.find((r) => r.id === j.id)!;
    expect(mine).toMatchObject({ kind: "repair", status: "open", asset_name: expect.any(String), detail: "Battery swollen", assigned: false });
    expect(JSON.stringify(rows)).not.toContain(staff().name);
    const detail = (await as(U.tech, (q) => q(`select public.job_detail($1) as d`, [j.id])))[0]!.d as { history: { type: string }[]; events: unknown[] };
    expect(detail.history.map((h) => h.type)).toContain("fault_reported");
    expect(JSON.stringify(detail)).not.toContain(staff().name);

    await as(U.tech, (q) => q(`select public.receive_job($1)`, [j.id]));
    await as(U.tech, (q) => q(`select public.receive_job($1)`, [j.id]));              // clicking twice is harmless
    await expect(as(U.tech2, (q) => q(`select public.receive_job($1)`, [j.id]))).rejects.toThrow(/no longer open/);
    expect((await jobFor(asset.id))!.status).toBe("received");
    await expect(as(U.tech2, (q) => q(`select public.complete_job($1, 'x')`, [j.id]))).rejects.toThrow(/assigned to someone else/);

    await as(U.tech, (q) => q(`select public.complete_job($1, 'Replaced battery')`, [j.id]));
    await expect(as(U.tech, (q) => q(`select public.complete_job($1, 'again')`, [j.id]))).rejects.toThrow(/already finished/);
    expect((await jobFor(asset.id))!.status).toBe("done");
    expect(await assetStatus(asset.id)).toBe("available");
    expect(await jobEvents(j.id)).toEqual(["created", "received", "completed"]);
    const resolved = (await db.query<{ note: string; actor_user_id: string }>(`select note, actor_user_id from public.asset_events where asset_id = $1 and type = 'fault_resolved'`, [asset.id])).rows;
    expect(resolved).toEqual([{ note: "Replaced battery", actor_user_id: U.tech }]);
    expect((await list(U.tech)).some((r) => r.id === j.id)).toBe(false);
    expect((await list(U.tech, "done")).some((r) => r.id === j.id)).toBe(true);
  });
  it("a manager resolving the fault by hand closes the open repair job", async () => {
    const asset = a.assets[2]!;
    await reportFault(asset);
    const j = (await jobFor(asset.id))!;
    await as(a.userId, (q) => q(`select public.manager_asset_action($1, 'resolve_fault')`, [asset.id]));
    expect((await jobFor(asset.id))!.status).toBe("done");
    expect(await jobEvents(j.id)).toEqual(["created", "completed"]);
  });
  it("a second fault report on the same item never makes a second open repair job", async () => {
    const asset = a.assets[2]!;
    await reportFault(asset);
    await db.query(`update public.assets set status = 'available' where id = $1`, [asset.id]);
    const open = await db.query(`select 1 from public.jobs where asset_id = $1 and kind = 'repair' and status = 'open'`, [asset.id]);
    expect(open.rows).toHaveLength(1);
    await expect(db.query(`insert into public.jobs (org_id, facility_id, asset_id, kind, title) values ($1, $2, $3, 'repair', 'dup')`, [a.orgId, a.facilityId, asset.id])).rejects.toThrow(/duplicate|unique/);
  });
});

describe("coordinators hand out work", () => {
  it("can create, assign and cancel jobs; technicians cannot; only people who can work jobs can be assigned", async () => {
    const asset = a.assets[1]!;
    const id = (await as(U.coord, (q) => q(`select public.create_job($1, 'other', 'Check the charger', 'Cable is loose', 'urgent', null) as id`, [asset.id])))[0]!.id as string;
    await expect(as(U.tech, (q) => q(`select public.assign_job($1, $2)`, [id, U.tech2]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.tech, (q) => q(`select public.cancel_job($1)`, [id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.coord, (q) => q(`select public.assign_job($1, $2)`, [id, U.viewer]))).rejects.toThrow(/cannot take jobs/);
    await expect(as(U.coord, (q) => q(`select public.assign_job($1, $2)`, [id, U.auditor]))).rejects.toThrow(/cannot take jobs/);
    await expect(as(U.coord, (q) => q(`select public.assign_job($1, $2)`, [id, U.techFar]))).rejects.toThrow(/cannot take jobs/);
    await as(U.coord, (q) => q(`select public.assign_job($1, $2)`, [id, U.tech2]));
    await expect(as(U.tech, (q) => q(`select public.receive_job($1)`, [id]))).rejects.toThrow(/assigned to someone else/);
    const asManager = (await list(U.coord)).find((r) => r.id === id)!;
    expect(asManager.assigned_label).toBe("tech2@example.test");
    const asTech = (await list(U.tech)).find((r) => r.id === id)!;
    expect(asTech.assigned).toBe(true);
    expect(asTech.assigned_label).toBeNull();
    const people = (await as(U.coord, (q) => q(`select public.job_assignees($1) as p`, [a.facilityId])))[0]!.p as { user_id: string }[];
    const ids = people.map((p) => p.user_id);
    expect(ids).toEqual(expect.arrayContaining([U.tech, U.tech2, U.coord, a.userId]));
    expect(ids).not.toContain(U.viewer); expect(ids).not.toContain(U.auditor); expect(ids).not.toContain(U.techFar);
    await expect(as(U.tech, (q) => q(`select public.job_assignees($1)`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await as(U.tech2, (q) => q(`select public.receive_job($1)`, [id]));
    await as(U.coord, (q) => q(`select public.cancel_job($1, 'No longer needed')`, [id]));
    expect((await db.query<{ status: string }>(`select status from public.jobs where id = $1`, [id])).rows[0]!.status).toBe("cancelled");
    await expect(as(U.tech2, (q) => q(`select public.complete_job($1)`, [id]))).rejects.toThrow(/already finished/);
    expect((await db.query<{ action: string }>(`select action from public.audit_log where action in ('job_created', 'job_assigned', 'job_cancelled') order by created_at`)).rows.map((r) => r.action))
      .toEqual(["job_created", "job_assigned", "job_cancelled"]);
  });
  it("refuses bad input", async () => {
    const asset = a.assets[1]!;
    await expect(as(U.coord, (q) => q(`select public.create_job($1, 'inspection', 'x')`, [asset.id]))).rejects.toThrow(/repair or other/);
    await expect(as(U.coord, (q) => q(`select public.create_job($1, 'other', '')`, [asset.id]))).rejects.toThrow(/Give the job a name/);
    await expect(as(U.coord, (q) => q(`select public.create_job($1, 'other', 'x', null, 'huge')`, [asset.id]))).rejects.toThrow(/priority/);
    await expect(as(U.coord, (q) => q(`select public.create_job($1, 'other', 'x')`, [b.assets[0]!.id]))).rejects.toThrow(/Not authorised/);
  });
});

describe("inspection jobs", () => {
  it("are raised once per due plan; completing one records the inspection; a failure raises a repair job", async () => {
    const asset = a.assets[0]!;
    await as(a.userId, (q) => q(`select public.manager_asset_action($1, 'resolve_fault')`, [asset.id])).catch(() => {});
    const planId = (await as(U.coord, (q) => q(`select public.create_maintenance_plan($1, 'Battery check', 30, '["Holds charge", "Screen clean"]'::jsonb, false, null) as id`, [asset.id])))[0]!.id as string;
    expect(await svc((q) => q(`select public.sweep_jobs(now()) as n`))).toEqual([{ n: 0 }]);
    await db.query(`update public.maintenance_plans set next_due_at = now() - interval '1 day' where id = $1`, [planId]);
    expect(await svc((q) => q(`select public.sweep_jobs(now()) as n`))).toEqual([{ n: 1 }]);
    expect(await svc((q) => q(`select public.sweep_jobs(now()) as n`))).toEqual([{ n: 0 }]);   // no second job for the same plan
    const j = (await jobFor(asset.id, "inspection"))!;
    await expect(as(U.tech, (q) => q(`select public.complete_job($1, null, 'maybe', '[true, true]'::jsonb)`, [j.id]))).rejects.toThrow(/pass or fail/);
    await expect(as(U.tech, (q) => q(`select public.complete_job($1, null, 'pass', '[true]'::jsonb)`, [j.id]))).rejects.toThrow(/Answer every checklist item|Tick every/);
    expect((await jobFor(asset.id, "inspection"))!.status).toBe("open");           // a refused completion leaves the job open
    await as(U.tech, (q) => q(`select public.complete_job($1, 'All good', 'pass', '[true, true]'::jsonb)`, [j.id]));
    expect((await jobFor(asset.id, "inspection"))!.status).toBe("done");
    expect((await db.query<{ result: string; note: string; done_by: string }>(`select result, note, done_by from public.maintenance_records where plan_id = $1`, [planId])).rows)
      .toEqual([{ result: "pass", note: "All good", done_by: U.tech }]);

    await db.query(`update public.maintenance_plans set next_due_at = now() - interval '1 day' where id = $1`, [planId]);
    await svc((q) => q(`select public.sweep_jobs(now())`));
    const j2 = (await jobFor(asset.id, "inspection"))!;
    expect(j2.id).not.toBe(j.id);
    await as(U.tech, (q) => q(`select public.complete_job($1, 'Battery weak', 'fail', '[false, true]'::jsonb)`, [j2.id]));
    expect(await assetStatus(asset.id)).toBe("faulty");
    expect((await jobFor(asset.id, "repair"))!.status).toBe("open");                // the failed inspection raised a repair job
  });
  it("only a coordinator or manager can manage plans; the sweep is service role only", async () => {
    await expect(as(U.tech, (q) => q(`select public.create_maintenance_plan($1, 'x', 5, '[]'::jsonb, false, null)`, [a.assets[1]!.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.viewer, (q) => q(`select public.create_maintenance_plan($1, 'x', 5, '[]'::jsonb, false, null)`, [a.assets[1]!.id]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.coord, (q) => q(`select public.sweep_jobs()`))).rejects.toThrow(/permission denied/);
    const plans = await as(U.coord, (q) => q(`select * from public.maintenance_plans`));
    expect(plans.length).toBeGreaterThan(0);
  });
});

describe("auditors and viewers can look but not touch", () => {
  it("see the job list, history and audit log, but cannot create, receive, complete or change anything", async () => {
    const open = (await list(U.auditor)).length;
    expect(open).toBeGreaterThan(0);
    expect((await list(U.viewer)).length).toBe(open);
    const j = (await jobFor(a.assets[0]!.id, "repair"))!;
    for (const u of [U.auditor, U.viewer]) {
      await expect(as(u, (q) => q(`select public.receive_job($1)`, [j.id]))).rejects.toThrow(/Not authorised/);
      await expect(as(u, (q) => q(`select public.complete_job($1)`, [j.id]))).rejects.toThrow(/Not authorised/);
      await expect(as(u, (q) => q(`select public.create_job($1, 'other', 'x')`, [a.assets[1]!.id]))).rejects.toThrow(/Not authorised/);
    }
    await as(U.auditor, async (q) => {
      expect((await q(`select * from public.asset_events`)).length).toBeGreaterThan(0);
      expect((await q(`select * from public.audit_log`)).length).toBeGreaterThan(0);
    });
    await expect(as(U.auditor, (q) => q(`select public.create_asset($1, 'x', '')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.auditor, (q) => q(`select public.record_inspection($1, 'pass', '[]'::jsonb, null)`, ["00000000-0000-4000-8000-000000000000"]))).rejects.toThrow();
  });
});

describe("the job history, retirement and offboarding", () => {
  it("job events cannot be changed or deleted", async () => {
    await expect(db.query(`update public.job_events set note = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.job_events`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.job_events`)).rejects.toThrow(/append-only/);
    await expect(as(a.userId, (q) => q(`select * from public.job_events`))).resolves.not.toHaveLength(0);
    await expect(as(a.userId, (q) => q(`insert into public.jobs (org_id, facility_id, asset_id, kind, title) values ($1, $2, $3, 'other', 'x')`, [a.orgId, a.facilityId, a.assets[1]!.id]))).rejects.toThrow(/permission denied/);
  });
  it("retiring an item cancels its open jobs", async () => {
    const asset = a.assets[2]!;
    const id = (await as(U.coord, (q) => q(`select public.create_job($1, 'other', 'Clean it') as id`, [asset.id])))[0]!.id as string;
    await as(a.userId, (q) => q(`select public.manager_asset_action($1, 'retire')`, [asset.id]));
    const row = (await db.query<{ status: string; completion_note: string }>(`select status, completion_note from public.jobs where id = $1`, [id])).rows[0]!;
    expect(row).toEqual({ status: "cancelled", completion_note: "Item retired" });
    expect(await jobEvents(id)).toEqual(["created", "cancelled"]);
  });
  it("another organisation's offboarding export includes its jobs and the delete removes them", async () => {
    await act(db, { action: "report_fault", pin: b.staff[0]!.pin, facilityId: b.facilityId, qr: b.assets[0]!.qr, note: "Cracked" });
    const doc = (await svc((q) => q(`select public.export_organisation($1) as d`, [b.orgId])))[0]!.d as Record<string, unknown[]>;
    expect(doc.jobs).toHaveLength(1); expect(doc.job_events).toHaveLength(1);
    const name = (await db.query<{ name: string }>(`select name from public.organizations where id = $1`, [b.orgId])).rows[0]!.name;
    await svc((q) => q(`select public.delete_organisation($1, $2)`, [b.orgId, name]));
    for (const t of ["jobs", "job_events"]) expect(Number((await db.query<{ n: string }>(`select count(*) n from public.${t} where org_id = $1`, [b.orgId])).rows[0]!.n)).toBe(0);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.jobs where org_id = $1`, [a.orgId])).rows[0]!.n)).toBeGreaterThan(0);
  });
});
