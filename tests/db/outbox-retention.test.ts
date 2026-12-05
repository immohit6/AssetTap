import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });
beforeEach(async () => { await db.exec(`delete from public.notification_outbox`); });

const NOW = "2026-12-03T00:00:00Z";
let n = 0;
async function queue(status: string, daysAgo: number, sentAt: boolean) {
  await db.query(
    `insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, status, created_at, sent_at)
     values ($1, $2, 'fault', $3, $4, 'person@example.test', '{}'::jsonb, $5, $6::timestamptz - make_interval(days => $7), case when $8 then $6::timestamptz - make_interval(days => $7) end)`,
    [a.orgId, a.facilityId, `retention-${++n}`, a.userId, status, NOW, daysAgo, sentAt]);
}
const purge = async (days?: number) =>
  withRole(db, "service_role", null, async (tx) => Number((await tx.query<{ r: number }>(days === undefined ? `select public.purge_old_notifications($1::timestamptz) as r` : `select public.purge_old_notifications($1::timestamptz, ${days}) as r`, [NOW])).rows[0]!.r));
const left = async () => (await db.query<{ status: string; n: number }>(`select status, count(*)::int n from public.notification_outbox group by 1 order by 1`)).rows;

describe("purging finished notifications", () => {
  it("removes sent and dead rows older than 90 days, and nothing else", async () => {
    await queue("sent", 91, true); await queue("sent", 120, true); await queue("dead", 100, false);   // old and finished: go
    await queue("sent", 89, true); await queue("dead", 30, false);                                      // recent: stay
    await queue("pending", 365, false); await queue("sending", 365, false);                             // never finished: stay, however old
    expect(await purge()).toBe(3);
    expect(await left()).toEqual([{ status: "dead", n: 1 }, { status: "pending", n: 1 }, { status: "sending", n: 1 }, { status: "sent", n: 1 }]);
  });

  it("is safe to run again, and honours a shorter window", async () => {
    await queue("sent", 10, true);
    expect(await purge()).toBe(0);
    expect(await purge(7)).toBe(1);
    expect(await purge(7)).toBe(0);
  });

  it("refuses a window shorter than a week", async () => {
    await expect(purge(6)).rejects.toThrow(/at least 7 days/);
    await expect(purge(0)).rejects.toThrow(/at least 7 days/);
  });

  it("only the service role can run it", async () => {
    for (const [role, user] of [["anon", null], ["authenticated", a.userId]] as const)
      await expect(withRole(db, role, user, (tx) => tx.query(`select public.purge_old_notifications()`))).rejects.toThrow(/permission denied/i);
  });
});
