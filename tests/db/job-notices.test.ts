import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
const U = {
  tech: "eeeeeeee-0000-4000-8000-0000000001f1",
  techFar: "eeeeeeee-0000-4000-8000-0000000001f3",
  viewer: "eeeeeeee-0000-4000-8000-0000000001f6",
};
type Notices = { unactioned: number; notices: { id: string; title: string; asset_name: string }[] };
const notices = async (user: string, facility = a.facilityId) =>
  (await withRole(db, "authenticated", user, (tx) => tx.query<{ n: Notices }>(`select public.my_job_notices($1) as n`, [facility]))).rows[0]!.n;
const dismiss = (user: string, job: string) => withRole(db, "authenticated", user, (tx) => tx.query(`select public.dismiss_job_notice($1)`, [job]));
const receive = (user: string, job: string) => withRole(db, "authenticated", user, (tx) => tx.query(`select public.receive_job($1)`, [job]));
const reportFault = async (asset: Org["assets"][number]) => {
  const r = await act(db, { action: "report_fault", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset.qr, note: "Cracked screen" });
  expect(r.ok).toBe(true);
  return (await db.query<{ id: string }>(`select id from public.jobs where asset_id = $1 and status = 'open'`, [asset.id])).rows[0]!.id;
};

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  const fac2 = (await withRole(db, "authenticated", a.userId, (tx) => tx.query<{ id: string }>(`select public.create_facility($1, 'Second Site', 'Australia/Perth') as id`, [a.orgId]))).rows[0]!.id;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@notice.test`]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'maintenance_technician'), ($3, $2, 'maintenance_technician'), ($4, $2, 'viewer')`, [U.tech, a.orgId, U.techFar, U.viewer]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3), ($4, $2, $5), ($6, $2, $3)`, [U.tech, a.orgId, a.facilityId, U.techFar, fac2, U.viewer]);
});
afterAll(async () => { await db.close(); });

describe("job pop-ups", () => {
  let job = "";

  it("a reported fault appears as a pop-up for the owner and for a technician at that facility", async () => {
    job = await reportFault(a.assets[0]!);
    for (const user of [a.userId, U.tech]) {
      const n = await notices(user);
      expect(n.unactioned).toBe(1);
      expect(n.notices.map((x) => x.id)).toEqual([job]);
      expect(n.notices[0]!.asset_name).toBe(a.assets[0]!.name);
    }
  });

  it("is not shown to a viewer, a technician at another facility, or another organisation", async () => {
    expect((await notices(U.viewer)).notices).toEqual([]);
    expect((await notices(U.techFar)).notices).toEqual([]);
    expect((await notices(f.b.userId)).notices).toEqual([]);
    await expect(dismiss(U.viewer, job)).rejects.toThrow(/Not authorised/);
    await expect(dismiss(f.b.userId, job)).rejects.toThrow(/Not authorised/);
  });

  it("dismissing hides it for that person only; the job stays unactioned", async () => {
    await dismiss(U.tech, job);
    await dismiss(U.tech, job);   // twice is harmless
    expect((await notices(U.tech)).notices).toEqual([]);
    expect((await notices(U.tech)).unactioned).toBe(1);
    expect((await notices(a.userId)).notices.map((x) => x.id)).toEqual([job]);
  });

  it("actioning the job clears it for everyone", async () => {
    await receive(U.tech, job);
    expect(await notices(a.userId)).toEqual({ unactioned: 0, notices: [] });
    expect(await notices(U.tech)).toEqual({ unactioned: 0, notices: [] });
  });

  it("the dismissal table is closed to browser roles", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      await expect(withRole(db, role, role === "anon" ? null : a.userId, (tx) => tx.query(`select * from public.job_notice_dismissals`))).rejects.toThrow(/permission denied/);
    }
  });
});
