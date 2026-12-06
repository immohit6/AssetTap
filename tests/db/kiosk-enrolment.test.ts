import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

// Feature 3: the QR code carries the same one-time link. These pin down the link's rules.
let db: PGlite;
let f: Fixtures;
const h = (c: string) => c.repeat(64).slice(0, 64);
const create = (enrol: string) => withRole(db, "authenticated", f.a.userId, async (tx) =>
  (await tx.query<{ id: string }>(`select public.create_kiosk($1, 'Ward tablet', $2) as id`, [f.a.facilityId, enrol])).rows[0]!.id);
const enrol = (link: string, device: string) => withRole(db, "service_role", null, async (tx) =>
  (await tx.query<{ r: { ok: boolean; kiosk_id?: string; code?: string } }>(`select public.enrol_kiosk($1, $2) as r`, [link, device])).rows[0]!.r);
const device = (d: string) => withRole(db, "service_role", null, async (tx) =>
  (await tx.query<{ r: { ok: boolean; facility_id?: string } }>(`select public.kiosk_by_device($1) as r`, [d])).rows[0]!.r);
const reissue = (id: string, link: string, user = f.a.userId) => withRole(db, "authenticated", user, (tx) => tx.query(`select public.reissue_kiosk_enrolment($1, $2)`, [id, link]));

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });

describe("tablet enrolment link (shown as a QR code)", () => {
  it("registers the tablet to the right facility, and works only once", async () => {
    const id = await create(h("1"));
    const r = await enrol(h("1"), h("a"));
    expect(r).toMatchObject({ ok: true, kiosk_id: id });
    expect((await device(h("a"))).facility_id).toBe(f.a.facilityId);
    expect(await enrol(h("1"), h("b"))).toMatchObject({ ok: false, code: "enrol_invalid" });   // a second scan does nothing
    expect((await device(h("b"))).ok).toBe(false);
  });

  it("an expired link does not work, and a new one can be made", async () => {
    const id = await create(h("2"));
    await db.query(`update public.kiosks set enrol_expires_at = now() - interval '1 minute' where id = $1`, [id]);
    expect((await enrol(h("2"), h("c"))).ok).toBe(false);
    await reissue(id, h("3"));
    expect((await enrol(h("3"), h("c"))).ok).toBe(true);
  });

  it("making a new link invalidates the unused old one", async () => {
    const id = await create(h("4"));
    await reissue(id, h("5"));
    expect((await enrol(h("4"), h("d"))).ok).toBe(false);
    expect((await enrol(h("5"), h("d"))).ok).toBe(true);
  });

  it("only that organisation's managers can make a new link", async () => {
    const id = await create(h("6"));
    await expect(reissue(id, h("7"), f.b.userId)).rejects.toThrow();
    expect((await enrol(h("6"), h("e"))).ok).toBe(true);
  });
});
