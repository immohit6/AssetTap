/**
 * Stage 4 part 3 (migration 20270104000300): integrity flags and supervisor verification. Each rule is tested on its own by building a finished
 * inspection and then setting its times, so the checks do not depend on how fast the test runs. Flags are advice: they never block anything.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org; let b: Org;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000e3";
const mgr = <T,>(user: string, fn: (q: Q) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const svc = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const phone = () => a.assets[0]!;
const second = () => a.assets[1]!;
const alex = () => a.staff[0]!;
const DEF = JSON.stringify({ fields: [{ key: "powers_on", label: "Powers on", type: "pass_fail", required: true }, { key: "clean", label: "Clean", type: "yes_no", required: true }] });
let template = "";
const sha = (n: number) => n.toString(16).padStart(64, "0");

const makePlan = async (asset = phone().id) => {
  const id = (await mgr(a.userId, (q) => q(`select public.create_maintenance_plan($1, 'Daily check', 1, '[]'::jsonb, false, null) as id`, [asset])))[0]!.id as string;
  await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, template]));
  return id;
};
const qrOf = (asset: string) => (asset === second().id ? second().qr : phone().qr);
interface RunOpts { plan: string; asset?: string; outcome?: "pass" | "fail"; answers?: Record<string, unknown>; photo?: { n: number; dhash?: string | null } }
/** A real inspection through the real functions. Returns the run id; flags from finishing are left as they are. */
const run = async (o: RunOpts) => {
  const asset = o.asset ?? phone().id;
  const s = (await svc(async (q) => (await q(`select public.inspection_start($1, $2, $3, 'src:t', $4::uuid) as r`, [qrOf(asset), alex().ref, alex().hash, o.plan]))[0]!.r as Row));
  const token = s.run_token as string;
  if (o.photo) {
    const r = (await svc(async (q) => (await q(`select public.inspection_evidence_begin($1, $2, $3, 1000) as r`, [token, sha(o.photo!.n), o.photo!.dhash === undefined ? "0123456789abcdef" : o.photo!.dhash]))[0]!.r as Row));
    await svc((q) => q(`select public.inspection_evidence_confirm($1)`, [r.id]));
  }
  const out = await svc(async (q) => (await q(`select public.inspection_finish($1, $2::jsonb, $3, null) as r`, [token, JSON.stringify(o.answers ?? { powers_on: "pass", clean: true }), o.outcome ?? "pass"]))[0]!.r as Row);
  expect(out.ok).toBe(true);
  return out.run_id as string;
};
/** Set a finished run's times (the ledger is protected, so the guard is switched off just for the test), clear its flags, and run the checks again. */
const retime = async (runId: string, t: { started?: string; finished?: string; duration?: number; photoAt?: string }) => {
  await db.exec(`alter table public.inspection_runs disable trigger inspection_runs_no_change; alter table public.inspection_flags disable trigger inspection_flags_guard`);
  await db.query(`update public.inspection_runs set started_at = coalesce($2::timestamptz, started_at), finished_at = coalesce($3::timestamptz, finished_at), duration_seconds = coalesce($4::int, duration_seconds) where id = $1`,
    [runId, t.started ?? null, t.finished ?? null, t.duration ?? null]);
  await db.query(`delete from public.inspection_flags where run_id = $1`, [runId]);
  await db.exec(`alter table public.inspection_runs enable trigger inspection_runs_no_change; alter table public.inspection_flags enable trigger inspection_flags_guard`);
  await db.query(`select public._inspection_flags_compute($1)`, [runId]);
};
const kinds = async (runId: string) => (await db.query<{ kind: string }>(`select kind from public.inspection_flags where run_id = $1 order by kind`, [runId])).rows.map((r) => r.kind);
const NOW = "2027-02-01T10:00:00Z";
const at = (min: number) => new Date(new Date(NOW).getTime() + min * 60000).toISOString();

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer3@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, a.orgId, a.facilityId]);
  template = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, 'inspection', 'Safety', 'Integrity check', 'x', $2::jsonb) as id`, [a.facilityId, DEF])))[0]!.id as string;
  await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [template]));
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts; update public.assets set status = 'available'`);
  await db.exec(`alter table public.inspection_flags disable trigger inspection_flags_guard; alter table public.inspection_flags disable trigger inspection_flags_no_truncate;
                 alter table public.inspection_verifications disable trigger inspection_verifications_no_change; alter table public.inspection_verifications disable trigger inspection_verifications_no_truncate;
                 alter table public.inspection_evidence disable trigger inspection_evidence_guard; alter table public.inspection_evidence disable trigger inspection_evidence_no_truncate;
                 alter table public.inspection_runs disable trigger inspection_runs_no_change; alter table public.inspection_runs disable trigger inspection_runs_no_truncate;
                 alter table public.maintenance_records disable trigger maintenance_records_no_update_delete; alter table public.maintenance_records disable trigger maintenance_records_no_truncate;
                 delete from public.inspection_flags; delete from public.inspection_verifications; delete from public.inspection_evidence; delete from public.inspection_runs;
                 delete from public.inspection_sessions; delete from public.maintenance_records; delete from public.maintenance_plans;
                 alter table public.inspection_flags enable trigger inspection_flags_guard; alter table public.inspection_flags enable trigger inspection_flags_no_truncate;
                 alter table public.inspection_verifications enable trigger inspection_verifications_no_change; alter table public.inspection_verifications enable trigger inspection_verifications_no_truncate;
                 alter table public.inspection_evidence enable trigger inspection_evidence_guard; alter table public.inspection_evidence enable trigger inspection_evidence_no_truncate;
                 alter table public.inspection_runs enable trigger inspection_runs_no_change; alter table public.inspection_runs enable trigger inspection_runs_no_truncate;
                 alter table public.maintenance_records enable trigger maintenance_records_no_update_delete; alter table public.maintenance_records enable trigger maintenance_records_no_truncate`);
});

describe("when the checks run", () => {
  it("finishing an inspection runs them: an instant one is flagged too fast, and is still recorded and counted", async () => {
    const plan = await makePlan();
    const id = await run({ plan });
    expect(await kinds(id)).toContain("too_fast");
    expect((await db.query<{ outcome: string }>(`select outcome from public.inspection_runs where id = $1`, [id])).rows[0]!.outcome).toBe("pass");
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.asset_events where type = 'inspection_passed' and created_at = (select finished_at from public.inspection_runs where id = $1)`, [id])).rows[0]!.n).toBe(1);
  });
  it("a problem inside the checks never stops an inspection being recorded", async () => {
    const plan = await makePlan();
    await db.exec(`alter function public._inspection_flags_compute(uuid) rename to _inspection_flags_compute_real;
                   create function public._inspection_flags_compute(p_run uuid) returns integer language plpgsql as $$ begin raise exception 'boom'; end $$;`);
    try {
      const id = await run({ plan });
      expect((await db.query<{ n: number }>(`select count(*)::int as n from public.inspection_runs where id = $1`, [id])).rows[0]!.n).toBe(1);
      expect(await kinds(id)).toEqual([]);
    } finally {
      await db.exec(`drop function public._inspection_flags_compute(uuid); alter function public._inspection_flags_compute_real(uuid) rename to _inspection_flags_compute;`);
    }
  });
  it("running the checks twice does not make the same flag twice", async () => {
    const plan = await makePlan(); const id = await run({ plan });
    await retime(id, { duration: 1 });
    await db.query(`select public._inspection_flags_compute($1)`, [id]);
    expect((await kinds(id)).filter((k) => k === "too_fast")).toHaveLength(1);
  });
});

describe("each rule", () => {
  it("too fast: under 3 seconds per answer, and at least 10 seconds", async () => {
    const plan = await makePlan(); const id = await run({ plan });
    await retime(id, { duration: 9 }); expect(await kinds(id)).toContain("too_fast");
    await retime(id, { duration: 10 }); expect(await kinds(id)).not.toContain("too_fast");
    await retime(id, { duration: 300 }); expect(await kinds(id)).toEqual([]);
  });
  it("identical answers: the same as the last two runs of this inspection by the same person", async () => {
    const plan = await makePlan();
    const r1 = await run({ plan }); await retime(r1, { started: at(-100), finished: at(-90), duration: 600 });
    const r2 = await run({ plan }); await retime(r2, { started: at(-60), finished: at(-50), duration: 600 });
    expect(await kinds(r2)).not.toContain("identical_answers");
    const r3 = await run({ plan }); await retime(r3, { started: at(-20), finished: at(-10), duration: 600 });
    expect(await kinds(r3)).toContain("identical_answers");
    const r4 = await run({ plan, answers: { powers_on: "pass", clean: false } }); await retime(r4, { started: at(0), finished: at(10), duration: 600 });
    expect(await kinds(r4)).not.toContain("identical_answers");
  });
  it("burst: three or more finished within five minutes by one person", async () => {
    const plan = await makePlan();
    const r1 = await run({ plan }); await retime(r1, { started: at(0), finished: at(1), duration: 60 });
    const r2 = await run({ plan }); await retime(r2, { started: at(1), finished: at(2), duration: 60 });
    expect(await kinds(r2)).not.toContain("burst");
    const r3 = await run({ plan }); await retime(r3, { started: at(2), finished: at(3), duration: 60 });
    expect(await kinds(r3)).toContain("burst");
    const r4 = await run({ plan }); await retime(r4, { started: at(30), finished: at(31), duration: 60 });
    expect(await kinds(r4)).not.toContain("burst");
  });
  it("retrospective: more than an hour between starting and finishing", async () => {
    const plan = await makePlan(); const id = await run({ plan });
    await retime(id, { started: at(0), finished: at(61), duration: 3660 }); expect(await kinds(id)).toContain("retrospective");
    await retime(id, { started: at(0), finished: at(59), duration: 3540 }); expect(await kinds(id)).not.toContain("retrospective");
  });
  it("missing evidence: a failed inspection with no photo (a pass without one, or a fail with one, is fine)", async () => {
    const plan = await makePlan();
    const fail = await run({ plan, outcome: "fail", answers: { powers_on: "fail", clean: true } }); await retime(fail, { started: at(0), finished: at(10), duration: 300 });
    expect(await kinds(fail)).toEqual(["missing_evidence"]);
    await db.exec(`update public.assets set status = 'available'`);
    const failPhoto = await run({ plan, outcome: "fail", answers: { powers_on: "fail", clean: true }, photo: { n: 11 } }); await retime(failPhoto, { started: at(30), finished: at(40), duration: 300 });
    expect(await kinds(failPhoto)).toEqual([]);
    const pass = await run({ plan, answers: { powers_on: "pass", clean: false } }); await retime(pass, { started: at(60), finished: at(70), duration: 300 });
    expect(await kinds(pass)).toEqual([]);
  });
  it("reused photo: the same file as an earlier inspection is flagged", async () => {
    const plan = await makePlan();
    const first = await run({ plan, photo: { n: 21 } }); await retime(first, { duration: 300 });
    const again = await run({ plan, photo: { n: 21 } }); await retime(again, { duration: 300 });
    const flag = (await db.query<{ detail: string }>(`select detail from public.inspection_flags where run_id = $1 and kind = 'reused_photo'`, [again])).rows[0];
    expect(flag?.detail).toMatch(/same file as one from an earlier inspection/);
    expect(await kinds(first)).not.toContain("reused_photo");
  });
  it("reused photo: nearly identical to a photo of a DIFFERENT item is flagged; of the same item, or not close enough, is not", async () => {
    const p1 = await makePlan(phone().id); const p2 = await makePlan(second().id);
    const first = await run({ plan: p1, photo: { n: 31, dhash: "ffff0000ffff0000" } }); await retime(first, { duration: 300 });
    const near = await run({ plan: p2, asset: second().id, photo: { n: 32, dhash: "ffff0000ffff0007" } }); await retime(near, { duration: 300 });   // 3 bits apart
    expect((await db.query<{ detail: string }>(`select detail from public.inspection_flags where run_id = $1 and kind = 'reused_photo'`, [near])).rows[0]?.detail).toMatch(/nearly identical to a photo of a different item/);
    const far = await run({ plan: p2, asset: second().id, photo: { n: 33, dhash: "ffff0000ffff000f" } }); await retime(far, { duration: 300 });   // 4 bits apart
    expect(await kinds(far)).not.toContain("reused_photo");
    const sameItem = await run({ plan: p1, photo: { n: 34, dhash: "ffff0000ffff0010" } }); await retime(sameItem, { duration: 300 });
    expect(await kinds(sameItem)).not.toContain("reused_photo");
    const noHash = await run({ plan: p2, asset: second().id, photo: { n: 35, dhash: null } }); await retime(noHash, { duration: 300 });
    expect(await kinds(noHash)).not.toContain("reused_photo");
  });
});

describe("resolving a review item", () => {
  const flagged = async () => { const plan = await makePlan(); const id = await run({ plan }); await retime(id, { duration: 1 }); const flag = (await db.query<{ id: string }>(`select id from public.inspection_flags where run_id = $1`, [id])).rows[0]!.id; return { id, flag }; };
  it("a manager resolves it with a note; it is audited and can be resolved once only", async () => {
    const x = await flagged();
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_flag_resolve($1, 'ok')`, [x.flag])), /short note/);
    await mgr(a.userId, (q) => q(`select public.inspection_flag_resolve($1, 'Spoke to them, it was a quick check')`, [x.flag]));
    const row = (await db.query<Row>(`select resolved_by, resolution_note from public.inspection_flags where id = $1`, [x.flag])).rows[0]!;
    expect(row).toEqual({ resolved_by: a.userId, resolution_note: "Spoke to them, it was a quick check" });
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where action = 'maintenance_plan_changed' and detail like 'Review item resolved (too_fast)%'`)).rows[0]!.n).toBe(1);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_flag_resolve($1, 'Trying again later')`, [x.flag])), /already resolved/);
  });
  it("a viewer and another customer cannot resolve; an unknown item is refused", async () => {
    const x = await flagged();
    await refuses(() => mgr(VIEWER, (q) => q(`select public.inspection_flag_resolve($1, 'Looks fine to me')`, [x.flag])), /./);
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_flag_resolve($1, 'Looks fine to me')`, [x.flag])), /./);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_flag_resolve('00000000-0000-4000-8000-000000000999', 'Looks fine to me')`)), /not found/);
  });
  it("a review item can never be deleted or reworded, and a resolved one never reopened", async () => {
    const x = await flagged();
    await refuses(() => db.query(`delete from public.inspection_flags`), /append-only/);
    await refuses(() => db.query(`truncate public.inspection_flags`), /append-only/);
    await refuses(() => db.query(`update public.inspection_flags set detail = 'changed' where id = $1`, [x.flag]), /append-only/);
    await mgr(a.userId, (q) => q(`select public.inspection_flag_resolve($1, 'Looked into it, fine')`, [x.flag]));
    await refuses(() => db.query(`update public.inspection_flags set resolved_at = null, resolved_by = null, resolution_note = null where id = $1`, [x.flag]), /append-only/);
  });
  it("the list shows open items to a viewer (not another customer), and resolved ones only when asked", async () => {
    const x = await flagged();
    const open = (await mgr(VIEWER, (q) => q(`select public.inspection_flags_list($1) as r`, [a.facilityId])))[0]!.r as Row[];
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: x.flag, kind: "too_fast", asset_name: phone().name, plan_title: "Daily check", staff_name: alex().name, run_id: x.id });
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_flags_list($1)`, [a.facilityId])), /./);
    await mgr(a.userId, (q) => q(`select public.inspection_flag_resolve($1, 'Checked with them')`, [x.flag]));
    expect(((await mgr(VIEWER, (q) => q(`select public.inspection_flags_list($1) as r`, [a.facilityId])))[0]!.r as Row[])).toHaveLength(0);
    const all = (await mgr(VIEWER, (q) => q(`select public.inspection_flags_list($1, true) as r`, [a.facilityId])))[0]!.r as Row[];
    expect(all).toHaveLength(1);
    expect(all[0]!.resolution_note).toBe("Checked with them");
  });
});

describe("supervisor verification", () => {
  const finished = async () => { const plan = await makePlan(); const id = await run({ plan }); await retime(id, { duration: 300 }); return id; };
  it("a manager verifies an inspection once; it is audited and shows in the list and the review", async () => {
    const id = await finished();
    await mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'verified', null)`, [id]));
    const rev = (await mgr(VIEWER, (q) => q(`select public.inspection_run_review($1) as r`, [id])))[0]!.r as { flags: unknown[]; verification: Row };
    expect(rev.verification).toMatchObject({ decision: "verified", note: null });
    const list = (await mgr(VIEWER, (q) => q(`select public.inspection_runs_list($1) as r`, [a.facilityId])))[0]!.r as Row[];
    expect(list.find((r) => r.id === id)).toMatchObject({ verification: "verified", open_flags: 0 });
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'verified', null)`, [id])), /already been reviewed/);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where action = 'maintenance_plan_changed' and detail = 'Inspection verified'`)).rows[0]!.n).toBe(1);
  });
  it("not accepted needs a reason; nothing is changed on the item or the plan automatically", async () => {
    const id = await finished();
    const before = (await db.query<Row>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!;
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'not_accepted', 'no')`, [id])), /Say why/);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'not_accepted', null)`, [id])), /Say why/);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'maybe', null)`, [id])), /Choose verified/);
    await mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'not_accepted', 'Photo does not show the radio')`, [id]));
    expect((await db.query<Row>(`select status from public.assets where id = $1`, [phone().id])).rows[0]).toEqual(before);
    const rev = (await mgr(a.userId, (q) => q(`select public.inspection_run_review($1) as r`, [id])))[0]!.r as { verification: Row };
    expect(rev.verification).toMatchObject({ decision: "not_accepted", note: "Photo does not show the radio" });
  });
  it("a viewer, another customer and the public cannot verify; the record can never change", async () => {
    const id = await finished();
    await refuses(() => mgr(VIEWER, (q) => q(`select public.inspection_verify($1, 'verified', null)`, [id])), /./);
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_verify($1, 'verified', null)`, [id])), /./);
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_run_review($1)`, [id])), /./);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.inspection_verify($1, 'verified', null)`, [id])), /permission denied/);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_verify('00000000-0000-4000-8000-000000000999', 'verified', null)`)), /not found/);
    await mgr(a.userId, (q) => q(`select public.inspection_verify($1, 'verified', null)`, [id]));
    await refuses(() => db.query(`update public.inspection_verifications set decision = 'not_accepted'`), /append-only/);
    await refuses(() => db.query(`delete from public.inspection_verifications`), /append-only/);
  });
});

describe("who can reach what", () => {
  it("the tables are closed to every app role, and the compute function is not callable from outside", async () => {
    for (const t of ["inspection_flags", "inspection_verifications"]) {
      await refuses(() => mgr(a.userId, (q) => q(`select * from public.${t}`)), /permission denied/);
      await refuses(() => svc((q) => q(`select * from public.${t}`)), /permission denied/);
    }
    await refuses(() => mgr(a.userId, (q) => q(`select public._inspection_flags_compute('00000000-0000-4000-8000-000000000999')`)), /permission denied/);
    await refuses(() => svc((q) => q(`select public._inspection_flags_compute('00000000-0000-4000-8000-000000000999')`)), /permission denied/);
  });
});
