import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { hashSignIn } from "@/lib/pin";

export const PEPPER = "test-pepper-0123456789abcdef";
const ROOT = join(__dirname, "..", "..");

export function migrationSql(): string[] {
  const dir = join(ROOT, "supabase", "migrations");
  return readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(join(dir, f), "utf8"));
}
export const bootstrapSql = () => readFileSync(join(__dirname, "bootstrap.sql"), "utf8");
export const seedSql = () => readFileSync(join(ROOT, "supabase", "seed.sql"), "utf8");

export async function createDb(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(bootstrapSql());
  for (const sql of migrationSql()) await db.exec(sql);
  return db;
}

export type Role = "anon" | "authenticated" | "service_role";

/** Run `fn` inside a transaction as a Supabase-style role (and JWT subject). Rolls back on throw. */
export async function withRole<T>(
  db: PGlite, role: Role, userId: string | null, fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? ""]);
    await tx.query(`select set_config('request.jwt.claims', $1, true)`,
      [userId ? JSON.stringify({ sub: userId, email: `${userId.slice(0, 8)}@example.test` }) : ""]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}

export const U_A = "aaaaaaaa-0000-4000-8000-00000000000a";
export const U_B = "bbbbbbbb-0000-4000-8000-00000000000b";

export interface Fixtures {
  a: Org;
  b: Org;
}
export interface Org {
  userId: string;
  orgId: string;
  facilityId: string;
  assets: { id: string; qr: string; short: string; name: string }[];
  staff: { id: string; pin: string; hash: string; name: string; ref: string }[];
}

/** Remembers which Employee ID goes with which PIN in which facility, so tests can keep saying "this PIN". */
const SIGN_INS = new Map<string, { orgId: string; ref: string }>();
const FACILITY_ORG = new Map<string, string>();
export const registerSignIn = (facilityId: string, pin: string, orgId: string, ref: string) => { FACILITY_ORG.set(facilityId, orgId); SIGN_INS.set(`${facilityId}|${pin}`, { orgId, ref }); };
export const signInFor = (facilityId: string, pin: string, ref?: string) => {
  const known = SIGN_INS.get(`${facilityId}|${pin}`);
  const orgId = known?.orgId ?? FACILITY_ORG.get(facilityId);
  const useRef = ref ?? known?.ref;
  if (!orgId || !useRef) throw new Error(`No staff registered for PIN ${pin} in ${facilityId}; pass ref`);
  return { orgId, ref: useRef };
};
export const randomHash = () => randomBytes(32).toString("hex");

/** Create a person the way a manager does, then give them a working PIN (as if they had completed setup). */
export async function addStaffWithPin(db: PGlite, userId: string, org: { orgId: string; facilityId: string }, name: string, ref: string, pin: string): Promise<{ id: string; hash: string }> {
  const id = await withRole(db, "authenticated", userId, async (tx) =>
    (await tx.query<{ id: string }>(`select public.create_staff($1, $2, $3, $4) as id`, [org.facilityId, name, ref, randomHash()])).rows[0]!.id);
  const hash = hashSignIn(PEPPER, org.orgId, ref, pin);
  await db.query(`update public.people set pin_hash = $1, credential_state = 'active', setup_hash = null, setup_expires_at = null, pin_set_at = now()
                   where id = (select person_id from public.staff where id = $2)`, [hash, id]);
  registerSignIn(org.facilityId, pin, org.orgId, ref);
  return { id, hash };
}

async function buildOrg(db: PGlite, userId: string, tag: string, pins: string[]): Promise<Org> {
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [userId, `${tag}@example.test`]);
  const org = await withRole(db, "authenticated", userId, async (tx) => {
    const r = await tx.query<{ r: { org_id: string; facility_id: string } }>(
      `select public.create_organization_with_facility($1, $2, 'Australia/Melbourne', 12) as r`,
      [`Org ${tag}`, `Facility ${tag}`]);
    return r.rows[0]!.r;
  });
  // Test organisations are explicit approved pilots (unlimited), as the operator would set them; sign-up itself now gives a trial.
  await db.query(`delete from public.facility_entitlements where org_id = $1`, [org.org_id]);
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now() where org_id = $1`, [org.org_id]);
  // The product now starts new facilities on end-of-shift returns with AM/PM/Night shifts. The long-standing test fixtures keep the original
  // fixed-hours behaviour so their expectations stay meaningful; the new defaults have their own suite (shift-policy.test.ts).
  await db.query(`update public.facilities set due_rule = 'hours', early_collect_minutes = 0, out_of_shift_policy = 'fixed_hours', grace_minutes = 0 where id = $1`, [org.facility_id]);
  await db.query(`delete from public.shifts where facility_id = $1`, [org.facility_id]);
  const assets: Org["assets"] = [];
  const staff: Org["staff"] = [];
  await withRole(db, "authenticated", userId, async (tx) => {
    for (const n of ["Phone", "Radio", "Key"]) {
      const r = await tx.query<{ r: { id: string; short_code: string } }>(
        `select public.create_asset($1, $2, 'Test') as r`, [org.facility_id, `${n} ${tag}`]);
      assets.push({ id: r.rows[0]!.r.id, short: r.rows[0]!.r.short_code, name: `${n} ${tag}`, qr: "" });
    }
    const q = await tx.query<{ id: string; qr_token: string }>(`select id, qr_token from public.assets`);
    for (const a of assets) a.qr = q.rows.find((x) => x.id === a.id)!.qr_token;
  });
  for (const [i, pin] of pins.entries()) {
    const ref = `${tag.toLowerCase()}-emp${i}`;
    const made = await addStaffWithPin(db, userId, { orgId: org.org_id, facilityId: org.facility_id }, `Staff ${tag}${i}`, ref, pin);
    staff.push({ id: made.id, pin, hash: made.hash, name: `Staff ${tag}${i}`, ref });
  }
  return { userId, orgId: org.org_id, facilityId: org.facility_id, assets, staff };
}

export async function buildFixtures(db: PGlite): Promise<Fixtures> {
  return {
    a: await buildOrg(db, U_A, "A", ["111111", "222222", "333333"]),
    b: await buildOrg(db, U_B, "B", ["444444", "555555"]),
  };
}

export interface ActionResult {
  ok: boolean;
  code?: string;
  message?: string;
  action?: string;
  at?: string;
  state?: string;
  asset?: { id: string; name: string; short_code: string };
  held?: { id: string }[];
  available?: { id: string }[];
  [k: string]: unknown;
}

export interface ActionArgs {
  action?: string;
  pin: string;
  /** Override the Employee ID (default: the one registered for this PIN). */
  ref?: string;
  facilityId: string;
  key?: string;
  source?: string;
  qr?: string | null;
  kioskId?: string | null;
  assetId?: string | null;
  note?: string | null;
  /** Shift choice during a handover overlap: a shift name, optionally "|double". */
  shift?: string | null;
  /** Employee ID of the colleague an item is offered to. */
  toRef?: string | null;
}

let keyCounter = 0;
export const newKey = () => `test-key-${Date.now()}-${++keyCounter}`;

/** Call perform_asset_action as service_role, exactly as the Next.js server does. */
export async function act(db: PGlite | Transaction, a: ActionArgs): Promise<ActionResult> {
  const who = signInFor(a.facilityId, a.pin, a.ref);
  const run = async (tx: PGlite | Transaction) => {
    const r = await tx.query<{ r: ActionResult }>(
      `select public.perform_asset_action($1, $2, $3, $4, $5, $6, $7::uuid, $8::uuid, $9, $10, $11) as r`,
      [a.action ?? "lookup", who.ref, hashSignIn(PEPPER, who.orgId, who.ref, a.pin), a.key ?? newKey(), a.source ?? "src:test",
        a.qr ?? null, a.kioskId ?? null, a.assetId ?? null, a.note ?? null, a.toRef ?? null, a.shift ?? null]);
    return r.rows[0]!.r;
  };
  if ("transaction" in db) {
    return withRole(db as PGlite, "service_role", null, run);
  }
  return run(db);
}

export async function makeKiosk(db: PGlite, org: Org, salt = "0"): Promise<string> {
  const enrol = salt.repeat(64).slice(0, 63) + "e";
  const device = salt.repeat(64).slice(0, 63) + "d";
  return withRole(db, "authenticated", org.userId, async (tx) => {
    const r = await tx.query<{ id: string }>(`select public.create_kiosk($1, 'Test kiosk', $2) as id`,
      [org.facilityId, enrol]);
    return r.rows[0]!.id;
  }).then(async (id) => {
    await withRole(db, "service_role", null, (tx) => tx.query(`select public.enrol_kiosk($1, $2)`, [enrol, device]));
    return id;
  });
}
