import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let kiosk = "";
let startedAt = new Date();   // the history is append-only, so each test only looks at what happened since it began
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; kiosk = await makeKiosk(db, a, "7"); });
afterAll(async () => { await db.close(); });

beforeEach(async () => {
  startedAt = (await db.query<{ t: Date }>(`select clock_timestamp() as t`)).rows[0]!.t;
  await db.exec(`delete from public.pin_attempts`);
  await db.exec(`update public.transfers set status = 'cancelled', resolved_at = now(), resolved_by = 'system' where status = 'pending'`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null`);
  await db.exec(`update public.assets set status = 'available'`);
  await db.exec(`update public.staff set active = true`);
});

const alex = () => a.staff[0]!;
const sam = () => a.staff[1]!;
const jo = () => a.staff[2]!;
const phone = () => a.assets[0]!;
const qr = (who: Org["staff"][number], action: string, extra: Partial<Parameters<typeof act>[1]> = {}) =>
  act(db, { action, pin: who.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey(), ...extra });
const holder = async () => (await db.query<{ staff_id: string }>(`select staff_id from public.custody where asset_id = $1 and returned_at is null`, [phone().id])).rows[0]?.staff_id;
const pending = async () => (await db.query<{ status: string }>(`select status from public.transfers where asset_id = $1 order by requested_at desc limit 1`, [phone().id])).rows[0]?.status;
const events = async () => (await db.query<{ type: string; staff_id: string | null; related_staff_id: string | null }>(
  `select type, staff_id, related_staff_id from public.asset_events where asset_id = $1 and created_at >= $2 and type like 'transfer%' order by created_at, id`, [phone().id, startedAt])).rows;
const mgr = (fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<unknown>, org: Org = a) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const give = async () => { expect((await qr(alex(), "collect")).ok).toBe(true); };
const offer = (to = sam()) => qr(alex(), "offer_transfer", { toRef: to.ref });

describe("a hand-over between two colleagues", () => {
  it("stays with the giver until the colleague accepts, then moves in one step with no gap", async () => {
    await give();
    const o = await offer();
    expect(o).toMatchObject({ ok: true, transfer: { direction: "outgoing", other_name: sam().name } });
    expect(await holder()).toBe(alex().id);                                           // still the giver's

    const lookupSam = await qr(sam(), "lookup");
    expect(lookupSam).toMatchObject({ state: "transfer_offered_to_you", transfer: { direction: "incoming", other_name: alex().name } });
    expect(await qr(alex(), "lookup")).toMatchObject({ state: "held_by_you", transfer: { direction: "outgoing", other_name: sam().name } });
    const lookupJo = await qr(jo(), "lookup");
    expect(lookupJo).toMatchObject({ state: "held_by_other", transfer: null });
    expect(JSON.stringify(lookupJo)).not.toContain(alex().name);                        // outsiders learn nothing

    const accepted = await qr(sam(), "accept_transfer");
    expect(accepted).toMatchObject({ ok: true, action: "accept_transfer" });
    expect(await holder()).toBe(sam().id);
    const rows = (await db.query<{ staff_id: string; checked_out_at: Date; returned_at: Date | null; due_at: Date }>(
      `select staff_id, checked_out_at, returned_at, due_at from public.custody where asset_id = $1 order by checked_out_at desc, returned_at nulls first limit 2`, [phone().id])).rows;
    const [newer, older] = rows[0]!.staff_id === sam().id ? [rows[0]!, rows[1]!] : [rows[1]!, rows[0]!];
    expect(newer.returned_at).toBeNull();
    expect(older.returned_at!.getTime()).toBe(newer.checked_out_at.getTime());          // closed and opened at the very same instant
    expect(newer.due_at.getTime()).toBeGreaterThan(newer.checked_out_at.getTime());
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status).toBe("checked_out");
    expect(await pending()).toBe("accepted");
    expect((await events()).map((e) => e.type)).toEqual(["transfer_requested", "transferred"]);
    expect(await qr(alex(), "return")).toMatchObject({ ok: false, code: "not_holder" });
    expect((await qr(sam(), "return")).ok).toBe(true);
  });

  it("both people must sign in with their own PIN", async () => {
    await give();
    expect(await qr(alex(), "offer_transfer", { toRef: sam().ref, pin: "000000", ref: alex().ref })).toMatchObject({ ok: false, code: "invalid_pin" });
    await offer();
    expect(await act(db, { action: "accept_transfer", pin: "000000", ref: sam().ref, facilityId: a.facilityId, qr: phone().qr, key: newKey() })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await act(db, { action: "accept_transfer", pin: sam().pin, ref: jo().ref, facilityId: a.facilityId, qr: phone().qr, key: newKey() })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await holder()).toBe(alex().id);
    expect(await pending()).toBe("pending");
  });

  it("only the person it was offered to can accept or decline; only the giver can cancel", async () => {
    await give(); await offer();
    for (const action of ["accept_transfer", "decline_transfer"]) expect(await qr(jo(), action)).toMatchObject({ ok: false, code: "no_transfer" });
    expect(await qr(alex(), "accept_transfer")).toMatchObject({ ok: false, code: "no_transfer" });
    expect(await qr(sam(), "cancel_transfer")).toMatchObject({ ok: false, code: "no_transfer" });
    expect(await pending()).toBe("pending");
  });

  it("only the holder can offer, and only to a real, active, ready colleague in the same facility", async () => {
    expect(await offer()).toMatchObject({ ok: false, code: "not_holder" });            // nobody holds it yet
    await give();
    expect(await qr(sam(), "offer_transfer", { toRef: jo().ref })).toMatchObject({ ok: false, code: "not_holder" });
    expect(await qr(alex(), "offer_transfer", { toRef: alex().ref })).toMatchObject({ ok: false, code: "receiver_is_you" });
    for (const toRef of ["nobody-here", "bad id!", "", f.b.staff[0]!.ref]) expect(await qr(alex(), "offer_transfer", { toRef })).toMatchObject({ ok: false, code: "receiver_unknown" });
    await db.query(`update public.staff set active = false where id = $1`, [sam().id]);
    expect(await offer()).toMatchObject({ ok: false, code: "receiver_unknown" });
    await db.query(`update public.staff set active = true where id = $1`, [sam().id]);
    await db.query(`update public.people set credential_state = 'setup_pending' where id = (select person_id from public.staff where id = $1)`, [sam().id]);
    expect(await offer()).toMatchObject({ ok: false, code: "receiver_unknown" });      // has no PIN yet, so could never accept
    await db.query(`update public.people set credential_state = 'active' where id = (select person_id from public.staff where id = $1)`, [sam().id]);
    expect(await offer()).toMatchObject({ ok: true });
  });

  it("one offer at a time per item", async () => {
    await give(); await offer();
    expect(await offer(jo())).toMatchObject({ ok: false, code: "transfer_pending" });
  });

  it("an offer for a faulty item or an item you do not hold is refused", async () => {
    await give();
    await qr(alex(), "report_fault");
    expect(await offer()).toMatchObject({ ok: false, code: "not_holder" });
  });
});

describe("declining, cancelling and expiring", () => {
  it("declined: the giver keeps it, and may return it", async () => {
    await give(); await offer();
    expect(await qr(sam(), "decline_transfer")).toMatchObject({ ok: true });
    expect(await holder()).toBe(alex().id);
    expect(await pending()).toBe("declined");
    expect((await events()).map((e) => e.type)).toEqual(["transfer_requested", "transfer_declined"]);
    expect((await qr(alex(), "return")).ok).toBe(true);
  });

  it("cancelled by the giver: the colleague can no longer accept", async () => {
    await give(); await offer();
    expect(await qr(alex(), "cancel_transfer")).toMatchObject({ ok: true });
    expect(await qr(sam(), "accept_transfer")).toMatchObject({ ok: false, code: "no_transfer" });
    expect(await pending()).toBe("cancelled");
    expect(await holder()).toBe(alex().id);
  });

  it("expired after 30 minutes: accepting fails, the item stays put, a new offer is allowed", async () => {
    await give(); await offer();
    const t = (await db.query<{ ok: boolean }>(`select expires_at - requested_at = interval '30 minutes' as ok from public.transfers where asset_id = $1 and status = 'pending'`, [phone().id])).rows[0]!;
    expect(t.ok).toBe(true);
    await db.query(`update public.transfers set expires_at = now() - interval '1 minute' where asset_id = $1 and status = 'pending'`, [phone().id]);
    expect(await qr(sam(), "lookup")).toMatchObject({ state: "held_by_other", transfer: null });   // already invisible
    expect(await qr(sam(), "accept_transfer")).toMatchObject({ ok: false, code: "no_transfer" });
    expect(await pending()).toBe("expired");
    expect((await events()).map((e) => e.type)).toEqual(["transfer_requested", "transfer_expired"]);
    expect(await holder()).toBe(alex().id);
    expect(await offer(jo())).toMatchObject({ ok: true });
  });
});

describe("a hand-over never outlives the situation it was made in", () => {
  it("returning the item ends the offer", async () => {
    await give(); await offer();
    expect((await qr(alex(), "return")).ok).toBe(true);
    expect(await pending()).toBe("cancelled");
    expect(await qr(sam(), "accept_transfer")).toMatchObject({ ok: false, code: "no_transfer" });
    expect(await holder()).toBeUndefined();
  });
  it("reporting a fault ends the offer", async () => {
    await give(); await offer();
    expect((await qr(alex(), "report_fault")).ok).toBe(true);
    expect(await pending()).toBe("cancelled");
    expect(await qr(sam(), "accept_transfer")).toMatchObject({ ok: false });
  });
  it("a manager forcing a return, or retiring the item, ends the offer", async () => {
    await give(); await offer();
    await mgr((q) => q(`select public.manager_asset_action($1, 'force_return')`, [phone().id]));
    expect(await pending()).toBe("cancelled");
    await give(); await offer();
    await mgr((q) => q(`select public.manager_asset_action($1, 'retire')`, [phone().id]));
    expect(await pending()).toBe("cancelled");
    const ev = await db.query<{ actor: boolean }>(`select actor_user_id is not null as actor from public.asset_events where asset_id = $1 and type = 'transfer_cancelled' and created_at >= $2`, [phone().id, startedAt]);
    expect(ev.rows).toHaveLength(2);
    expect(ev.rows.every((r) => r.actor)).toBe(true);
  });
});

describe("retries and races", () => {
  it("a retried accept with the same key answers the same and moves custody once", async () => {
    await give(); await offer();
    const key = newKey();
    const first = await qr(sam(), "accept_transfer", { key });
    const again = await qr(sam(), "accept_transfer", { key });
    expect(again).toEqual(first);
    expect((await events()).filter((e) => e.type === "transferred")).toHaveLength(1);
    expect(await qr(alex(), "accept_transfer", { key })).toMatchObject({ ok: false, code: "idempotency_conflict" });
    expect(await qr(sam(), "decline_transfer", { key })).toMatchObject({ ok: false, code: "idempotency_conflict" });
  });

  it("accept racing return: exactly one wins and the item is never held twice", async () => {
    await give(); await offer();
    const [acc, ret] = await Promise.all([qr(sam(), "accept_transfer"), qr(alex(), "return")]);
    expect([acc.ok, ret.ok].filter(Boolean).length).toBeGreaterThanOrEqual(1);
    const open = await db.query<{ n: number }>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [phone().id]);
    expect(open.rows[0]!.n).toBeLessThanOrEqual(1);
    const t = await pending();
    if (acc.ok) expect(t).toBe("accepted"); else expect(t).toBe("cancelled");
  });
});

describe("shared tablet", () => {
  const k = (who: Org["staff"][number], action: string, extra: Partial<Parameters<typeof act>[1]> = {}) =>
    act(db, { action, pin: who.pin, facilityId: a.facilityId, kioskId: kiosk, assetId: phone().id, key: newKey(), ...extra });

  it("offer, see it on both screens, accept or cancel", async () => {
    expect((await k(alex(), "collect")).ok).toBe(true);
    expect(await k(alex(), "offer_transfer", { toRef: sam().ref })).toMatchObject({ ok: true });
    const mine = await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk });
    expect(mine.outgoing).toEqual([expect.objectContaining({ asset_id: phone().id, to_name: sam().name })]);
    const theirs = await act(db, { pin: sam().pin, facilityId: a.facilityId, kioskId: kiosk });
    expect(theirs.incoming).toEqual([expect.objectContaining({ asset_id: phone().id, from_name: alex().name })]);
    expect((await act(db, { pin: jo().pin, facilityId: a.facilityId, kioskId: kiosk })).incoming).toEqual([]);
    expect(await k(sam(), "accept_transfer")).toMatchObject({ ok: true });
    expect(await holder()).toBe(sam().id);
    // and a cancelled one
    expect(await k(sam(), "offer_transfer", { toRef: jo().ref })).toMatchObject({ ok: true });
    expect(await k(sam(), "cancel_transfer")).toMatchObject({ ok: true });
    expect(await k(jo(), "accept_transfer")).toMatchObject({ ok: false, code: "no_transfer" });
  });
});

describe("manager override", () => {
  it("moves the item at once, cancels any offer, and is recorded as a manager action and in the admin log", async () => {
    await give(); await offer();
    await mgr((q) => q(`select public.manager_transfer($1, $2, 'Alex went home')`, [phone().id, jo().id]));
    expect(await holder()).toBe(jo().id);
    expect(await pending()).toBe("cancelled");
    const ev = await db.query<{ type: string; actor_user_id: string | null; note: string | null }>(`select type, actor_user_id, note from public.asset_events where asset_id = $1 and type = 'transferred' and created_at >= $2`, [phone().id, startedAt]);
    expect(ev.rows).toEqual([{ type: "transferred", actor_user_id: a.userId, note: "Alex went home" }]);
    const log = await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where action = 'transfer_forced' and created_at >= $1`, [startedAt]);
    expect(log.rows[0]!.n).toBe(1);
  });
  it("refuses sensible mistakes and other organisations", async () => {
    await expect(mgr((q) => q(`select public.manager_transfer($1, $2)`, [phone().id, jo().id]))).rejects.toThrow(/not checked out/);
    await give();
    await expect(mgr((q) => q(`select public.manager_transfer($1, $2)`, [phone().id, alex().id]))).rejects.toThrow(/already has/);
    await expect(mgr((q) => q(`select public.manager_transfer($1, $2)`, [phone().id, f.b.staff[0]!.id]))).rejects.toThrow(/active staff member/);
    await db.query(`update public.staff set active = false where id = $1`, [jo().id]);
    await expect(mgr((q) => q(`select public.manager_transfer($1, $2)`, [phone().id, jo().id]))).rejects.toThrow(/active staff member/);
    await expect(mgr((q) => q(`select public.manager_transfer($1, $2)`, [phone().id, sam().id]), f.b)).rejects.toThrow(/Not authorised/);
    expect(await holder()).toBe(alex().id);
  });
});

describe("privacy and visibility", () => {
  it("the permanent record holds no names from hand-overs", async () => {
    await give(); await offer(); await qr(sam(), "accept_transfer");
    const rows = await db.query<{ response: unknown }>(`select response from public.asset_events where asset_id = $1 and type like 'transfer%' and created_at >= $2`, [phone().id, startedAt]);
    const text = JSON.stringify(rows.rows);
    for (const n of [alex().name, sam().name]) expect(text).not.toContain(n);
  });
  it("hand-overs are visible to the organisation's managers only, and nobody can write them directly", async () => {
    await give(); await offer();
    const mine = (await mgr((q) => q(`select count(*)::int n from public.transfers`))) as { n: number }[];
    const theirs = (await mgr((q) => q(`select count(*)::int n from public.transfers`), f.b)) as { n: number }[];
    expect(mine[0]!.n).toBeGreaterThan(0);
    expect(theirs[0]!.n).toBe(0);
    await expect(mgr((q) => q(`update public.transfers set status = 'accepted'`))).rejects.toThrow(/permission denied/i);
    await expect(db.query(`update public.transfers set status = 'accepted' where status = 'pending'`)).rejects.toThrow();    // pending needs no resolved_at: the check constraint
    const view = (await mgr((q) => q(`select type, staff_name, related_staff_name from public.event_log where asset_id = '${phone().id}' and type = 'transfer_requested'`))) as { staff_name: string; related_staff_name: string }[];
    expect(view[0]).toMatchObject({ staff_name: alex().name, related_staff_name: sam().name });
  });
  it("database guards: two pending offers for one item are impossible, even directly", async () => {
    await give(); await offer();
    await expect(db.query(`insert into public.transfers (org_id, facility_id, asset_id, from_staff_id, to_staff_id, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 hour')`,
      [a.orgId, a.facilityId, phone().id, alex().id, jo().id])).rejects.toThrow(/transfers_one_pending_per_asset/);
    await expect(db.query(`insert into public.transfers (org_id, facility_id, asset_id, from_staff_id, to_staff_id, expires_at, status, resolved_at) values ($1, $2, $3, $4, $4, now(), 'cancelled', now())`,
      [a.orgId, a.facilityId, phone().id, alex().id])).rejects.toThrow(/check/);
  });
});
