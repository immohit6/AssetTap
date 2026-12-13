import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

import { GET as companyRoute } from "@/app/api/company/route";
import { GET as legalRoute } from "@/app/api/legal/[doc]/route";
import { getPublicCompany, getContacts, getPublishedLegal } from "@/lib/company";

const answer = (map: Record<string, unknown>) => rpc.mockImplementation(async (fn: string) => (fn in map ? { data: map[fn], error: null } : { data: null, error: { message: "missing" } }));
beforeEach(() => { rpc.mockReset(); });

describe("public company details", () => {
  it("formats what the owner made public and returns nothing else", async () => {
    answer({ public_company_profile: { version: 4, legal_name: "Asset Tap Pty Ltd", abn: "51824753556", phone: "+61390000000", sales_email: "hello@assettap.com.au",
      address: { line: "1 Example St", suburb: "Melbourne", state: "VIC", postcode: "3000" } } });
    const c = await getPublicCompany();
    expect(c).toEqual({ version: 4, legal_name: "Asset Tap Pty Ltd", abn: "51824753556", abn_display: "51 824 753 556", phone: "+61390000000", phone_display: "03 9000 0000",
      phone_tel: "tel:+61390000000", sales_email: "hello@assettap.com.au", address: { line: "1 Example St", suburb: "Melbourne", state: "VIC", postcode: "3000", text: "1 Example St, Melbourne VIC 3000" } });
  });
  it("re-checks every value on the way out, so a bad row cannot reach a public page", async () => {
    for (const bad of [{ sales_email: "a@b.com,evil@x.com" }, { phone: "javascript:1" }, { abn: "123" }, { address: { state: "XX" } }, { legal_name: "x".repeat(500) }]) {
      answer({ public_company_profile: { version: 1, ...bad } });
      expect(await getPublicCompany(), JSON.stringify(bad)).toBeNull();
    }
  });
  it("the API answers 503 when the database is unreachable, never an error message", async () => {
    answer({});
    const r = await companyRoute();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false });
  });
  it("the API is cacheable for about a minute and carries no cookies", async () => {
    answer({ public_company_profile: { version: 1, sales_email: "hello@assettap.com.au" } });
    const r = await companyRoute();
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toMatch(/s-maxage=60/);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    expect((await r.json()).company.sales_email).toBe("hello@assettap.com.au");
  });
});

describe("contacts the app uses itself", () => {
  it("uses the owner's support address, then the sales one, then the built-in one", async () => {
    answer({ company_contacts: { support_email: "help@assettap.com.au", sales_email: "hello@assettap.com.au" } });
    expect((await getContacts()).support).toBe("help@assettap.com.au");
  });
  it("gives each kind of email its own sender", async () => {
    answer({ company_contacts: { staff_email: "alerts@assettap.com.au", staff_name: "Alerts", admin_email: "no-reply@assettap.com.au", promo_email: "hello@news.assettap.com.au" } });
    expect((await getContacts()).senders).toEqual({
      staff: { email: "alerts@assettap.com.au", name: "Alerts" }, admin: { email: "no-reply@assettap.com.au", name: "Asset Tap" }, billing: { email: "no-reply@assettap.com.au", name: "Asset Tap" }, promotion: { email: "hello@news.assettap.com.au", name: "Asset Tap" } });
  });
  it("billing has its own sender and replies to the accounts address, and falls back to the admin address", async () => {
    answer({ company_contacts: { admin_email: "no-reply@assettap.com.au", billing_email: "billing@assettap.com.au", billing_name: "Billing", accounts_email: "accounts@assettap.com.au" } });
    const c = await getContacts();
    expect(c.senders.billing).toEqual({ email: "billing@assettap.com.au", name: "Billing" });
    expect(c.accounts).toBe("accounts@assettap.com.au");
    answer({ company_contacts: { admin_email: "no-reply@assettap.com.au" } });
    expect((await getContacts()).senders.billing).toEqual({ email: "no-reply@assettap.com.au", name: "Asset Tap" });
    expect((await getContacts()).accounts).toBeNull();
  });
  it("staff alerts use the admin address until a staff one is entered, but promotions never borrow another address", async () => {
    answer({ company_contacts: { admin_email: "no-reply@assettap.com.au" } });
    expect((await getContacts()).senders).toEqual({ staff: { email: "no-reply@assettap.com.au", name: "Asset Tap" }, admin: { email: "no-reply@assettap.com.au", name: "Asset Tap" }, billing: { email: "no-reply@assettap.com.au", name: "Asset Tap" }, promotion: null });
    answer({ company_contacts: { staff_email: "alerts@assettap.com.au" } });
    expect((await getContacts()).senders).toEqual({ staff: { email: "alerts@assettap.com.au", name: "Asset Tap" }, admin: null, billing: null, promotion: null });
    answer({ company_contacts: {} });
    expect((await getContacts()).senders).toEqual({ staff: null, admin: null, billing: null, promotion: null });
  });
  it("falls back to the built-in address when nothing is set, the record is invalid, or the database is down", async () => {
    for (const data of [{}, { support_email: "not an email" }]) { answer({ company_contacts: data }); expect((await getContacts()).support).toBe("admin@assettap.com.au"); }
    answer({}); expect((await getContacts()).support).toBe("admin@assettap.com.au");
  });
});

describe("published Terms and Privacy", () => {
  it("the API gives structured blocks, never HTML, and only for the two known documents", async () => {
    answer({ public_legal_document: { version: "2027-01", effective_from: "2027-01-19T13:00:00Z", body: "# Terms\n\n<script>alert(1)</script> [x](javascript:alert(1))" } });
    const r = await legalRoute(new Request("https://x.test/api/legal/terms"), { params: Promise.resolve({ doc: "terms" }) });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.blocks[0]).toEqual({ type: "h1", inline: [{ text: "Terms" }] });
    expect(JSON.stringify(body)).not.toContain("javascript:");
    for (const bad of ["cookies", "../etc/passwd", "Terms", "terms.json", ""]) {
      const x = await legalRoute(new Request("https://x.test/api/legal/x"), { params: Promise.resolve({ doc: bad }) });
      expect(x.status, bad).toBe(404);
    }
  });
  it("is 404 until the owner publishes something, and 404 (not an error) when the database is down", async () => {
    answer({ public_legal_document: null });
    expect((await legalRoute(new Request("https://x.test/"), { params: Promise.resolve({ doc: "privacy" }) })).status).toBe(404);
    answer({});
    expect(await getPublishedLegal("privacy")).toBeNull();
  });
});
