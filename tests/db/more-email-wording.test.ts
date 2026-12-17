/** Final programme 1.2 (migration 20270109000200): wording for the task, quarantine and warranty e-mails, the {task} placeholder, and parity between the database and the preview rules. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";
import { wordingError } from "../../lib/notifications/wording";

let db: PGlite;
type Row = Record<string, unknown>;
const OWNER = "eeeeeeee-0000-4000-8000-0000000000e9";
const asOwner = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", OWNER, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OWNER, aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const textError = async (s: string, i: string) => (await db.query<Row>(`select public._notification_text_error($1, $2) as e`, [s, i])).rows[0]!.e as string | null;

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'owner9@example.test')`, [OWNER]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner')`, [OWNER]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OWNER]);
});
afterAll(async () => { await db.close(); });

describe("the five new e-mails", () => {
  it.each(["task_reminder", "task_missed", "task_escalation", "asset_quarantined", "warranty_expiry"])("%s can be saved, is returned to the worker, and can be reset", async (kind) => {
    await asOwner((q) => q(`select public.platform_notification_template_save($1, 'About {task}', '{task} at {facility} needs a look by {when}.', 'Clearer for managers')`, [kind]));
    const worker = (await withRole(db, "service_role", null, (tx) => tx.query(`select public.notification_template_overrides() as o`))).rows[0] as { o: Record<string, { subject: string }> };
    expect(worker.o[kind]!.subject).toBe("About {task}");
    await asOwner((q) => q(`select public.platform_notification_template_reset($1, 'Back to the built-in text')`, [kind]));
  });
  it("an unknown kind is still refused", async () => {
    await expect(asOwner((q) => q(`select public.platform_notification_template_save('guest_access_ended', 'Hello there', 'A long enough opening text.', 'Not allowed')`))).rejects.toThrow(/cannot be changed/);
  });
});

describe("the preview rules match the database rules", () => {
  const cases: [string, string][] = [
    ["Overdue: {asset}", "{asset} at {facility} was due at {when} and is now {duration} overdue."],
    ["Task: {task}", "{task} at {facility} is due at {when}."],
    ["ab", "A long enough opening text."], ["Good subject", "short"], ["Line one\nLine two", "A long enough opening text."],
    ["Good subject", "Please visit https://evil.example now."], ["Good subject", "Go to www.evil.example today."], ["Good subject", "Write to boss@evil.example now."],
    ["Good {resident}", "A long enough opening text."], ["Good subject", "A long enough opening text {"], ["Good subject", "A long enough\u0007 opening text."],
    ["Good {task} {", "A long enough opening text."], ["Good subject", "{TASK} is not allowed, uppercase."],
  ];
  it.each(cases)("%j / %j", async (s, i) => {
    const db_ = await textError(s, i);
    const ts = wordingError(s, i);
    expect(ts === null).toBe(db_ === null);
    if (db_) expect(ts).toBe(db_.replace("approved placeholders", "approved placeholders"));
  });
});
