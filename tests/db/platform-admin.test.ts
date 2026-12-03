import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let fixtures: Fixtures;
const managerId = "cccccccc-0000-4000-8000-00000000000c";

beforeAll(async () => {
  db = await createDb();
  fixtures = await buildFixtures(db);
  await db.query("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())",
    [managerId, "confirmed-manager@example.test"]);
});
afterAll(async () => { await db.close(); });

describe("platform admin", () => {
  it("keeps the facility directory and platform writes away from facility managers", async () => {
    for (const statement of [
      "select * from public.platform_list_facilities('', 0)",
      "select public.platform_get_site_settings()",
      "select public.platform_save_site_settings(null, '{}'::jsonb)",
      "select public.platform_update_facility(null, null, 'Test', 'UTC', 1)",
      "select public.platform_add_manager(null, null, 'other@example.test')",
      "select public.platform_remove_manager(null, null, null)",
    ]) {
      await expect(withRole(db, "authenticated", fixtures.a.userId, (tx) => tx.query(statement)))
        .rejects.toThrow(/permission denied/);
    }
  });

  it("saves global website settings through the server role and logs the change", async () => {
    const settings = { monthlyPrice: 129, annualPrice: 1290 };
    await withRole(db, "service_role", null, async (tx) => {
      await tx.query("select public.platform_save_site_settings($1, $2::jsonb)",
        [fixtures.a.userId, JSON.stringify(settings)]);
      const saved = await tx.query<{ settings: object }>("select public.platform_get_site_settings() as settings");
      expect(saved.rows[0]?.settings).toEqual(settings);
    });
    const log = await db.query("select actor_id from public.platform_admin_log where action = 'website_updated'");
    expect(log.rows).toEqual([{ actor_id: fixtures.a.userId }]);
    await expect(withRole(db, "service_role", null, (tx) =>
      tx.query("select * from public.public_site_settings"))).rejects.toThrow(/permission denied/);
  });

  it("updates only the selected facility and searches across organisations", async () => {
    await withRole(db, "service_role", null, async (tx) => {
      await tx.query("select public.platform_update_facility($1, $2, 'New facility name', 'Australia/Perth', 24)",
        [fixtures.a.userId, fixtures.b.facilityId]);
      const all = await tx.query("select name from public.platform_list_facilities('', 0) order by name");
      expect(all.rows).toEqual([{ name: "Facility A" }, { name: "New facility name" }]);
      const matched = await tx.query("select id, overdue_hours from public.platform_list_facilities('ORG B', 0)");
      expect(matched.rows).toEqual([{ id: fixtures.b.facilityId, overdue_hours: 24 }]);
    });
  });

  it("grants access once, preserves tenant isolation, and removes managers without removing owners", async () => {
    const { a, b } = fixtures;
    const grant = (facility: string) => withRole(db, "service_role", null, async (tx) => {
      const result = await tx.query<{ granted: boolean }>(
        "select public.platform_add_manager($1, $2, 'confirmed-manager@example.test') as granted", [a.userId, facility]);
      return result.rows[0]?.granted;
    });
    expect(await grant(a.facilityId)).toBe(true);
    expect(await grant(a.facilityId)).toBe(false);
    await expect(grant(b.facilityId)).rejects.toThrow(/already belongs to another organisation/);
    const visible = () => withRole(db, "authenticated", managerId, (tx) => tx.query("select id from public.facilities"));
    expect((await visible()).rows).toEqual([{ id: a.facilityId }]);

    const remove = (userId: string) => withRole(db, "service_role", null, async (tx) => {
      const result = await tx.query<{ removed: boolean }>(
        "select public.platform_remove_manager($1, $2, $3) as removed", [a.userId, a.facilityId, userId]);
      return result.rows[0]?.removed;
    });
    expect(await remove(a.userId)).toBe(false);
    expect(await remove(managerId)).toBe(true);
    expect(await remove(managerId)).toBe(false);
    expect((await visible()).rows).toEqual([]);
    expect((await db.query("select action from public.platform_admin_log where manager_id = $1 order by created_at",
      [managerId])).rows).toEqual([{ action: "manager_added" }, { action: "manager_removed" }]);
  });
});
