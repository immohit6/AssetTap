import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let kiosk = "";

type Row = Record<string, unknown>;
type Board = {
  selected: { name: string; status: string; collected: number; returned: number; still_out: number } | null;
  assets: { id: string; state: string; shift: string | null }[];
  handover: { id: string | null; outgoing_shift: string; incoming_shift: string; change_at: string; can_confirm: boolean;
              confirmations: { side: string; name: string; note: string | null; on_tablet: boolean; snapshot: Row }[]; escalated: boolean } | null;
  history: { id: string; confirmations: unknown[] }[];
  shifts: { name: string }[];
};

// Minutes since local (UTC) midnight, rounded, as HH:MM.
const hm = (offsetMin: number) => {
  const d = new Date(Date.now() + offsetMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const minuteFloor = (offsetMin: number) => { const d = new Date(Date.now() + offsetMin * 60_000); d.setUTCSeconds(0, 0); return d; };

const board = (shift: string | null = null, user = a.userId) =>
  withRole(db, "authenticated", user, async (tx) => (await tx.query<{ b: Board }>(`select public.handover_board($1, $2) as b`, [a.facilityId, shift])).rows[0]!.b);
const confirm = (side: string, note: string | null = null, user = a.userId) =>
  withRole(db, "authenticated", user, async (tx) => (await tx.query<{ r: Row }>(`select public.handover_confirm($1, $2, $3) as r`, [a.facilityId, side, note])).rows[0]!.r);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  await db.query(`update public.facilities set timezone = 'UTC', alerts_enabled = true where id = $1`, [a.facilityId]);
  await db.query(`insert into auth.users (id, email) values ($1, 'owner-a@example.test') on conflict (id) do update set email = excluded.email`, [a.userId]);
  // "Outgoing" finishes 10 minutes from now; "Incoming" started 5 minutes ago (a 15-minute handover overlap).
  // "Late" closes the day, overlapping both by 15 minutes.
  const shifts = [{ name: "Outgoing", start: hm(-470), end: hm(10) }, { name: "Incoming", start: hm(-5), end: hm(475) }, { name: "Late", start: hm(460), end: hm(-455) }];
  await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_facility_rules($1, 'end_of_shift', 12, 0, $2::jsonb)`, [a.facilityId, JSON.stringify(shifts)]));
  kiosk = await makeKiosk(db, a);
});
afterAll(async () => { await db.close(); });

describe("handover dashboard", () => {
  it("shows the selected shift, every item with its state, and the handover at the end of that shift", async () => {
    await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, shift: "Outgoing" });
    const b = await board("Outgoing");
    expect(b.shifts.map((s) => s.name).sort()).toEqual(["Incoming", "Late", "Outgoing"]);
    expect(b.selected).toMatchObject({ name: "Outgoing", status: "running", collected: 1, returned: 0, still_out: 1 });
    expect(b.assets).toHaveLength(3);
    expect(b.assets.find((x) => x.id === a.assets[0]!.id)).toMatchObject({ state: "out", shift: "Outgoing" });
    expect(b.assets.filter((x) => x.state === "available")).toHaveLength(2);
    expect(b.handover).toMatchObject({ outgoing_shift: "Outgoing", incoming_shift: "Incoming", can_confirm: true, id: null, confirmations: [] });
    expect(new Date(b.handover!.change_at).getTime()).toBe(minuteFloor(-5).getTime());
  });

  it("without a shift named, shows the running shift (the incoming one during the overlap)", async () => {
    expect((await board(null)).selected?.name).toBe("Incoming");
  });

  it("is refused to people from another organisation", async () => {
    await expect(board("Outgoing", f.b.userId)).rejects.toThrow();
  });
});

describe("digital handover confirmation", () => {
  it("staff confirm on the tablet with ID and PIN; a wrong PIN is refused and nothing is recorded", async () => {
    const bad = await act(db, { action: "handover_confirm", pin: a.staff[1]!.pin, ref: a.staff[0]!.ref, facilityId: a.facilityId, kioskId: kiosk, shift: "outgoing" });
    expect(bad.ok).toBe(false);
    const ok = await act(db, { action: "handover_confirm", pin: a.staff[0]!.pin, facilityId: a.facilityId, kioskId: kiosk, shift: "outgoing", note: "Phone 3 battery weak.\u0007" });
    expect(ok).toMatchObject({ ok: true, side: "outgoing", outgoing_shift: "Outgoing", incoming_shift: "Incoming" });
    const b = await board("Outgoing");
    expect(b.handover!.confirmations).toHaveLength(1);
    expect(b.handover!.confirmations[0]).toMatchObject({ side: "outgoing", name: a.staff[0]!.name, note: "Phone 3 battery weak.", on_tablet: true });
    expect(b.handover!.confirmations[0]!.snapshot).toMatchObject({ out: 1, held_by_outgoing: 1, available: 2 });
  });

  it("each side can be confirmed only once", async () => {
    const again = await act(db, { action: "handover_confirm", pin: a.staff[1]!.pin, facilityId: a.facilityId, kioskId: kiosk, shift: "outgoing" });
    expect(again).toMatchObject({ ok: false, code: "handover_unavailable" });
    expect(String(again.message)).toMatch(/already been confirmed/);
  });

  it("the tablet sign-in lists the handover in progress and which sides are done", async () => {
    const look = await act(db, { action: "lookup", pin: a.staff[1]!.pin, facilityId: a.facilityId, kioskId: kiosk });
    expect((look as unknown as { handover: Row }).handover).toMatchObject({ outgoing_shift: "Outgoing", incoming_shift: "Incoming", confirmed: ["outgoing"] });
  });

  it("a signed-in manager confirms the other side; the audit log records both", async () => {
    await confirm("incoming", "All good");
    const b = await board("Outgoing");
    expect(b.handover!.confirmations.map((c) => c.side)).toEqual(["outgoing", "incoming"]);
    expect(b.history).toHaveLength(1);
    const audit = await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where facility_id = $1 and action = 'handover_confirmed'`, [a.facilityId]);
    expect(audit.rows[0]!.n).toBe(1);   // the manager's; the tablet confirmation is kept, with the staff member, in its own record
  });

  it("confirmations cannot be changed or deleted, even by the database owner", async () => {
    await expect(db.query(`update public.handover_confirmations set note = 'changed'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.handover_confirmations`)).rejects.toThrow(/append-only/);
    await expect(withRole(db, "authenticated", a.userId, (tx) => tx.query(`select * from public.handover_confirmations`))).rejects.toThrow();
  });

  it("an unknown side is refused", async () => {
    await expect(confirm("sideways")).rejects.toThrow(/outgoing or incoming/);
  });
});

describe("reminders and escalation", () => {
  const outbox = async (kind: string) =>
    (await db.query<{ n: number }>(`select count(*)::int as n from public.notification_outbox where facility_id = $1 and kind = $2`, [a.facilityId, kind])).rows[0]!.n;
  const sweep = (at: Date) => withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: Row }>(`select public.handover_sweep($1) as r`, [at.toISOString()])).rows[0]!.r);

  it("reminds managers before the next change, once", async () => {
    // The next change is Incoming -> Late, when Late starts.
    const next = minuteFloor(460);
    const before = new Date(next.getTime() - 20 * 60_000);
    await sweep(before);
    await sweep(before);
    expect(await outbox("handover_reminder")).toBe(1);
  });

  it("escalates a handover nobody confirmed, once, and records it; a fully confirmed one is not escalated", async () => {
    const next = minuteFloor(460);
    const after = new Date(next.getTime() + 45 * 60_000);
    const r1 = await sweep(after);
    await sweep(after);
    expect(r1).toMatchObject({ escalations: 1 });
    expect(await outbox("handover_escalation")).toBe(1);
    const rec = await db.query<{ n: number }>(`select count(*)::int as n from public.handover_escalations where org_id = $1 and kind = 'escalation'`, [a.orgId]);
    expect(rec.rows[0]!.n).toBe(1);
    // The handover confirmed by both sides earlier (5 minutes ago) is past its 30-minute escalation window 40 minutes from now: no escalation.
    const r2 = await sweep(minuteFloor(40));
    expect(r2).toMatchObject({ escalations: 0 });
  });

  it("settings are checked and audited", async () => {
    await expect(withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_handover_settings($1, 300, 30)`, [a.facilityId]))).rejects.toThrow(/reminder/);
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_handover_settings($1, 15, 20)`, [a.facilityId]));
    await expect(withRole(db, "authenticated", f.b.userId, (tx) => tx.query(`select public.set_handover_settings($1, 15, 20)`, [a.facilityId]))).rejects.toThrow();
    expect((await board()).history.length).toBeGreaterThan(0);
  });
});
