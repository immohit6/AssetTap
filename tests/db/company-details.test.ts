/**
 * Company details and Terms/Privacy text (migration 20270119000100).
 * Two unrelated organisations are present and every role is tried: only the platform owner, with a fresh authenticator code, may change anything;
 * the public readers are server-only; published text can never change.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000f1";   // platform owner
const SA = "dddddddd-0000-4000-8000-0000000000f2";   // platform service administrator
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const now = () => Math.floor(Date.now() / 1000);
const asUser = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Json[]>) => Promise<T>, fresh = true) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, email: `${user.slice(0, 8)}@example.test`, aal: "aal2", amr: [{ method: "totp", timestamp: fresh ? now() : now() - 3600 }] })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Json[]);
  });
const asServer = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Json[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Json[]));
const rows = async (sql: string, p: unknown[] = []) => (await db.query<Json>(sql, p)).rows;
const set = (patch: Json, user = OP, fresh = true) => asUser(user, async (q) => (await q(`select public.platform_set_company_profile($1::jsonb) as r`, [JSON.stringify(patch)]))[0]!.r as Json, fresh);
const profile = () => asUser(OP, async (q) => (await q(`select public.platform_get_company_profile() as r`))[0]!.r as Json);
const publicProfile = () => asServer(async (q) => (await q(`select public.public_company_profile() as r`))[0]!.r as Json);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [id, e] of [[OP, "op"], [SA, "sa"]]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${e}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [OP, SA]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [OP, SA]);
});
afterAll(async () => { await db.close(); });

describe("business number and phone checks", () => {
  it.each([["51 824 753 556", true], ["53004085616", true], ["12 345 678 901", false], ["11111111111", false], ["5182475355", false], ["abc", false], ["", false]])("ABN %s -> %s", async (v, ok) => {
    expect((await rows(`select public._valid_abn($1) as r`, [v]))[0]!.r).toBe(ok);
  });
  it.each([["004 085 616", true], ["005749986", true], ["123 456 789", false], ["12345678", false]])("ACN %s -> %s", async (v, ok) => {
    expect((await rows(`select public._valid_acn($1) as r`, [v]))[0]!.r).toBe(ok);
  });
  it.each([["03 9000 0000", "+61390000000"], ["0400 000 000", "+61400000000"], ["+61 3 9000 0000", "+61390000000"], ["(02) 9000-0000", "+61290000000"],
    ["1300 000 000", "1300000000"], ["1800 123 456", "1800123456"], ["13 11 11", "131111"]])("phone %s is stored as %s", async (v, out) => {
    expect((await rows(`select public._clean_au_phone($1) as r`, [v]))[0]!.r).toBe(out);
  });
  it.each(["12345", "0000 000 000", "+1 415 555 0100", "03 9000 000", "phone", "1900 123 456"])("phone %s is refused", async (v) => {
    await expect(rows(`select public._clean_au_phone($1)`, [v])).rejects.toThrow(/Australian phone number/);
  });
});

describe("who can change company details", () => {
  it("nobody can touch the table directly, whatever their role", async () => {
    for (const [role, user] of [["anon", null], ["authenticated", f.a.userId], ["authenticated", OP], ["service_role", null]] as const) {
      await expect(withRole(db, role, user, (tx) => tx.query(`select * from public.company_profile`)), `${role} select`).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, user, (tx) => tx.query(`insert into public.company_profile (singleton) values (true)`)), `${role} insert`).rejects.toThrow(/permission denied/);
    }
  });
  it("only the platform owner may read or change it: not visitors, customers of either organisation, or a service administrator", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      ["anon read", () => withRole(db, "anon", null, (tx) => tx.query(`select public.platform_get_company_profile()`))],
      ["anon set", () => withRole(db, "anon", null, (tx) => tx.query(`select public.platform_set_company_profile('{"phone":"03 9000 0000"}'::jsonb)`))],
      ["org A manager", () => set({ phone: "03 9000 0000" }, f.a.userId)],
      ["org B manager", () => set({ phone: "03 9000 0000" }, f.b.userId)],
      ["service admin", () => set({ phone: "03 9000 0000" }, SA)],
      ["service admin read", () => asUser(SA, (q) => q(`select public.platform_get_company_profile()`))],
      ["server read", () => asServer((q) => q(`select public.platform_get_company_profile()`))],
    ];
    for (const [who, run] of attempts) await expect(run(), who).rejects.toThrow(/Not authorised|permission denied/);
  });
  it("needs a fresh authenticator code to change, but not to read", async () => {
    await expect(set({ phone: "03 9000 0000" }, OP, false)).rejects.toThrow(/authenticator code/);
    await expect(profile()).resolves.toMatchObject({ version: 0 });
  });
  it("the public readers are for the server only", async () => {
    for (const fn of ["public_company_profile()", "company_contacts()", "public_legal_document('terms')"]) {
      for (const [role, user] of [["anon", null], ["authenticated", f.a.userId], ["authenticated", OP]] as const)
        await expect(withRole(db, role, user, (tx) => tx.query(`select public.${fn}`)), `${role} ${fn}`).rejects.toThrow(/permission denied/);
      await expect(asServer((q) => q(`select public.${fn}`)), `server ${fn}`).resolves.toBeTruthy();
    }
  });
});

describe("saving, clearing and validating", () => {
  it("saves and normalises each field", async () => {
    const r = await set({ legal_name: "  Asset Tap Pty Ltd ", abn: "51 824 753 556", acn: "004 085 616", gst_registered: true, sales_email: "Sales@AssetTap.com.au",
      support_email: "support@assettap.com.au", privacy_email: "privacy@assettap.com.au", accounts_email: "accounts@assettap.com.au", phone: "03 9000 0000",
      phone_hours: "Mon-Fri 9am to 5pm AEST", address_line: "1 Example St", address_suburb: "Melbourne", address_state: "vic", address_postcode: "3000", governing_law_state: "vic" });
    expect(r.version).toBe(1);
    expect(await profile()).toMatchObject({ legal_name: "Asset Tap Pty Ltd", abn: "51824753556", acn: "004085616", gst_registered: true, sales_email: "sales@assettap.com.au",
      phone: "+61390000000", address_state: "VIC", governing_law_state: "VIC" });
  });
  it("a partial change leaves every other field alone and says what changed", async () => {
    const r = await set({ phone_hours: "Mon-Fri 8am to 6pm AEST" });
    expect(r.changed).toEqual(["phone_hours"]);
    expect(await profile()).toMatchObject({ legal_name: "Asset Tap Pty Ltd", phone: "+61390000000", phone_hours: "Mon-Fri 8am to 6pm AEST", version: 2 });
  });
  it("saving the same values again changes nothing and writes no audit line", async () => {
    const before = Number((await rows(`select count(*) n from public.platform_audit_log where action = 'company_profile_set'`))[0]!.n);
    expect((await set({ phone: "03 9000 0000" })).changed).toEqual([]);
    expect(Number((await rows(`select count(*) n from public.platform_audit_log where action = 'company_profile_set'`))[0]!.n)).toBe(before);
  });
  it.each([
    ["a bad ABN", { abn: "12 345 678 901" }, /ABN check/], ["a bad ACN", { acn: "123 456 789" }, /ACN check/], ["a bad email", { support_email: "not-an-email" }, /valid email/],
    ["a bad phone", { phone: "12345" }, /Australian phone/], ["markup in a name", { legal_name: "<b>Asset</b>" }, /cannot contain/], ["a bad state", { address_state: "XX" }, /violates check|state/i],
    ["a bad postcode", { address_postcode: "30000" }, /violates check|postcode/i], ["an unknown field", { role: "owner" }, /Unknown field/], ["a very long name", { trading_name: "x".repeat(121) }, /too long/],
    ["unknown public fields", { public_fields: ["abn", "accounts_email"] }, /violates check/], ["gst as text", { gst_registered: "yes" }, /yes or no/],
    ["public fields not a list", { public_fields: "abn" }, /must be a list/],
  ])("refuses %s", async (_n, patch, msg) => { await expect(set(patch as Json)).rejects.toThrow(msg); });
  it("an empty value clears a field", async () => {
    await set({ acn: "", phone_hours: "" });
    expect(await profile()).toMatchObject({ acn: null, phone_hours: null });
  });
  it("the sales email can be changed but never removed", async () => {
    await expect(set({ sales_email: "" })).rejects.toThrow(/cannot be removed|not removed/);
    await expect(set({ sales_email: null })).rejects.toThrow(/not removed/);
    await set({ sales_email: "hello@assettap.com.au" });
    expect((await profile()).sales_email).toBe("hello@assettap.com.au");
  });
  it("every changed field is audited with its old and new value, and unchanged fields are not", async () => {
    const a = await rows(`select detail, previous_value, new_value, actor_user_id from public.platform_audit_log where action = 'company_profile_set' order by id`);
    expect(a.length).toBeGreaterThan(10);
    expect(a.find((r) => r.detail === "sales_email" && r.new_value === "hello@assettap.com.au")).toMatchObject({ previous_value: "sales@assettap.com.au", actor_user_id: OP });
    expect(a.find((r) => r.detail === "phone_hours" && r.new_value === "Mon-Fri 8am to 6pm AEST")).toBeTruthy();
    expect(a.filter((r) => r.detail === "legal_name")).toHaveLength(1);
  });
});

describe("what the public sees", () => {
  it("nothing is public until the owner says so", async () => {
    expect(await publicProfile()).toEqual({ version: expect.any(Number) });
  });
  it("only the fields marked public, in a clean shape, and never the accounts email", async () => {
    await set({ public_fields: ["abn", "legal_name", "sales_email", "phone", "address"] });
    const p = await publicProfile();
    expect(p).toMatchObject({ abn: "51824753556", legal_name: "Asset Tap Pty Ltd", sales_email: "hello@assettap.com.au", phone: "+61390000000",
      address: { line: "1 Example St", suburb: "Melbourne", state: "VIC", postcode: "3000" } });
    for (const hidden of ["accounts_email", "support_email", "privacy_email", "acn", "gst_registered", "updated_by"]) expect(p, hidden).not.toHaveProperty(hidden);
  });
  it("a field stops being public as soon as it is cleared", async () => {
    await set({ phone: "" });
    expect(await publicProfile()).not.toHaveProperty("phone");
    expect((await profile()).public_fields).not.toContain("phone");
  });
  it("the app's own contact reader gives the server what it needs, including private details", async () => {
    const c = await asServer(async (q) => (await q(`select public.company_contacts() as r`))[0]!.r as Json);
    expect(c).toMatchObject({ sales_email: "hello@assettap.com.au", support_email: "support@assettap.com.au", accounts_email: "accounts@assettap.com.au" });
  });
});

describe("the addresses emails are sent from (staff, admin, promotion)", () => {
  const pairs = [["staff", "alerts@assettap.com.au", "Asset Tap alerts"], ["admin", "No-Reply@AssetTap.com.au", "Asset Tap"], ["promo", "hello@news.assettap.com.au", "Asset Tap news"]] as const;
  it("each is saved with a display name, validated, and stays private", async () => {
    await set(Object.fromEntries(pairs.flatMap(([k, e, n]) => [[`${k}_email`, e], [`${k}_name`, n]])));
    expect(await profile()).toMatchObject({ staff_email: "alerts@assettap.com.au", admin_email: "no-reply@assettap.com.au", promo_email: "hello@news.assettap.com.au", promo_name: "Asset Tap news" });
    for (const k of ["staff", "admin", "promo"]) {
      await expect(set({ [`${k}_email`]: "not-an-email" }), k).rejects.toThrow(/valid email/);
      await expect(set({ [`${k}_name`]: "<b>x</b>" }), k).rejects.toThrow(/cannot contain/);
      await expect(set({ [`${k}_name`]: "x".repeat(81) }), k).rejects.toThrow(/too long/);
      await expect(set({ public_fields: [`${k}_email`] }), k).rejects.toThrow(/violates check/);
    }
  });
  it("none is ever in the public profile, even when the owner makes other details public", async () => {
    await set({ public_fields: ["abn", "legal_name", "sales_email"] });
    const p = await publicProfile();
    for (const k of ["staff_email", "staff_name", "admin_email", "admin_name", "promo_email", "promo_name"]) expect(p, k).not.toHaveProperty(k);
  });
  it("reaches the server's contact reader, and nobody else can change them", async () => {
    const c = await asServer(async (q) => (await q(`select public.company_contacts() as r`))[0]!.r as Json);
    expect(c).toMatchObject({ staff_email: "alerts@assettap.com.au", admin_email: "no-reply@assettap.com.au", promo_email: "hello@news.assettap.com.au" });
    for (const [who, user, fresh] of [["org A", f.a.userId, true], ["org B", f.b.userId, true], ["service admin", SA, true]] as const)
      await expect(set({ promo_email: "x@y.com" }, user, fresh), who).rejects.toThrow(/Not authorised/);
    await expect(set({ promo_email: "x@y.com" }, OP, false)).rejects.toThrow(/authenticator code/);
  });
  it("each can be cleared on its own, and every change is audited", async () => {
    await set({ promo_email: "", promo_name: "" });
    expect(await profile()).toMatchObject({ promo_email: null, promo_name: null, staff_email: "alerts@assettap.com.au" });
    const a = await rows(`select new_value from public.platform_audit_log where action = 'company_profile_set' and detail = 'promo_email' order by id`);
    expect(a.map((r) => r.new_value)).toEqual(["hello@news.assettap.com.au", null]);
  });
});

const TEXT = (title: string) => `# ${title}\n\n` + "This is the approved text. ".repeat(20) + "\r\n\r\n## 1. Things\u0001\r\n\r\nMore text here.";
const save = (doc: string, body: string, user = OP) => asUser(user, (q) => q(`select public.platform_save_legal_draft($1, $2)`, [doc, body]));
const publish = (doc: string, version: string, eff: string, req: boolean, user = OP, fresh = true) =>
  asUser(user, (q) => q(`select public.platform_publish_legal($1, $2, $3::timestamptz, $4)`, [doc, version, eff, req]), fresh);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

describe("Terms and Privacy text", () => {
  it("only the owner can save a draft, and control characters and Windows line breaks are cleaned", async () => {
    for (const [who, user] of [["org A", f.a.userId], ["org B", f.b.userId], ["service admin", SA]] as const) await expect(save("terms", TEXT("Terms"), user), who).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.platform_save_legal_draft('terms', 'x')`))).rejects.toThrow(/permission denied/);
    await save("terms", TEXT("Terms"));
    const [d] = await rows(`select body from public.legal_drafts where doc = 'terms'`);
    expect(d!.body).not.toMatch(/[\r\u0001]/);
    expect(d!.body).toContain("## 1. Things");
  });
  it("refuses an unknown document", async () => {
    await expect(save("cookies", TEXT("x"))).rejects.toThrow(/Unknown document/);
    await expect(asUser(OP, (q) => q(`select public.platform_get_legal('cookies')`))).rejects.toThrow(/Unknown document/);
  });
  it("publishing needs a fresh code, a valid name, an acceptable date, enough text and an unused version name", async () => {
    await expect(publish("terms", "v1", inDays(0), false, OP, false)).rejects.toThrow(/authenticator code/);
    await expect(publish("terms", "v 1!", inDays(0), false)).rejects.toThrow(/version name/);
    await expect(publish("terms", "v1", inDays(-30), false)).rejects.toThrow(/effective date/);
    await expect(publish("privacy", "v1", inDays(0), false)).rejects.toThrow(/Save the text first/);
    await save("privacy", "too short");
    await expect(publish("privacy", "v1", inDays(0), false)).rejects.toThrow(/at least 200/);
    for (const [who, user] of [["org A", f.a.userId], ["service admin", SA]] as const) await expect(publish("terms", "v1", inDays(0), false, user), who).rejects.toThrow(/Not authorised/);
  });
  it("published text is shown publicly from its effective date, display only unless acceptance is required", async () => {
    await publish("terms", "2027-01", inDays(0), false);
    const doc = await asServer(async (q) => (await q(`select public.public_legal_document('terms') as r`))[0]!.r as Json);
    expect(doc).toMatchObject({ version: "2027-01" });
    expect(doc.body).toContain("approved text");
    expect((await rows(`select public.legal_current() as r`))[0]!.r).toEqual({});          // not required of customers
    const status = (await rows(`select public.legal_status($1) as r`, [f.a.userId]))[0]!.r as Json;
    expect(status.required).toBe(false);
  });
  it("a future version is not shown until its date, and the earlier one stays in force", async () => {
    await save("terms", TEXT("Terms v2"));
    await publish("terms", "2027-02", inDays(30), false);
    const now1 = await asServer(async (q) => (await q(`select public.public_legal_document('terms') as r`))[0]!.r as Json);
    expect(now1.version).toBe("2027-01");
    const later = await asServer(async (q) => (await q(`select public.public_legal_document('terms', $1::timestamptz) as r`, [inDays(31)]))[0]!.r as Json);
    expect(later.version).toBe("2027-02");
  });
  it("a version name cannot be reused", async () => {
    await expect(publish("terms", "2027-01", inDays(0), false)).rejects.toThrow(/already used/);
  });
  it("published text can never be edited or deleted, by anyone, and editing the draft does not change it", async () => {
    await save("terms", TEXT("Changed afterwards"));
    const doc = await asServer(async (q) => (await q(`select public.public_legal_document('terms') as r`))[0]!.r as Json);
    expect(doc.body).toContain("# Terms");
    await expect(db.query(`update public.legal_documents set body = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.legal_documents`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.legal_documents`)).rejects.toThrow(/append-only/);
    for (const role of ["anon", "authenticated", "service_role"] as const)
      await expect(withRole(db, role, role === "authenticated" ? OP : null, (tx) => tx.query(`select * from public.legal_documents`)), role).rejects.toThrow(/permission denied/);
  });
  it("making customers accept a version is a separate, explicit choice", async () => {
    await save("privacy", TEXT("Privacy"));
    await publish("privacy", "p-2027-01", inDays(0), true);
    expect((await rows(`select public.legal_current() as r`))[0]!.r).toEqual({ privacy: "p-2027-01" });
    const status = (await rows(`select public.legal_status($1) as r`, [f.b.userId]))[0]!.r as Json;
    expect(status).toMatchObject({ required: true, missing: ["privacy"] });
  });
  it("the owner can list versions and read an old one", async () => {
    const list = await asUser(OP, async (q) => (await q(`select public.platform_get_legal('terms') as r`))[0]!.r as Json);
    expect(list.versions.map((v: Json) => v.version)).toEqual(["2027-02", "2027-01"]);
    expect(list.draft.body).toContain("Changed afterwards");
    const body = await asUser(OP, async (q) => (await q(`select public.platform_get_legal_version('terms', '2027-01') as r`))[0]!.r as string);
    expect(body).toContain("# Terms");
  });
  it("publishing is audited", async () => {
    const a = await rows(`select detail, new_value from public.platform_audit_log where action = 'legal_published' order by id`);
    expect(a.map((r) => r.detail)).toEqual(["terms 2027-01", "terms 2027-02", "privacy p-2027-01"]);
    expect(a[2]!.new_value).toMatch(/acceptance required/);
  });
});
