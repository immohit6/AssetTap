import { beforeEach, describe, expect, it, vi } from "vitest";
import { allowedOrigins, judgeEnquiry, looksLikeLinkSpam, originAllowed } from "@/lib/enquiry";

const good = { type: "demo", name: "  Dana Lee ", email: " DANA@Example.com ", organisation: "Riverside Care", message: "We have 3 wards.", equipment: "40", facilities: 2, source: "/pricing", elapsed_ms: 9000 };

describe("what an enquiry may contain", () => {
  it("accepts a normal enquiry and tidies it", () => {
    const v = judgeEnquiry(good);
    expect(v.kind).toBe("store");
    if (v.kind === "store") expect(v.enquiry).toMatchObject({ name: "Dana Lee", email: "dana@example.com", equipment: 40, facilities: 2 });
  });
  it.each([
    ["unknown type", { ...good, type: "billing" }], ["unknown field", { ...good, admin: true }], ["no name", { ...good, name: "  " }],
    ["name with a line break", { ...good, name: "A\nBcc: x@y.z" }], ["bad email", { ...good, email: "not-an-email" }], ["email with a space", { ...good, email: "a b@c.de" }],
    ["huge message", { ...good, message: "x".repeat(2001) }], ["negative equipment", { ...good, equipment: -1 }], ["decimal facilities", { ...good, facilities: 1.5 }],
    ["text equipment", { ...good, equipment: "lots" }], ["source with a host", { ...good, source: "https://evil.test/x" }], ["source without a slash", { ...good, source: "pricing" }],
    ["not an object", "hello"], ["null", null], ["array", [good]],
  ])("refuses %s", (_n, body) => { expect(judgeEnquiry(body).kind).toBe("invalid"); });
  it("strips control characters", () => {
    const v = judgeEnquiry({ ...good, message: "hi\u0000 there\u001b" });
    expect(v.kind === "store" && v.enquiry.message).toBe("hi there");
  });
  it("silently drops bots without storing", () => {
    expect(judgeEnquiry({ ...good, website: "http://spam.test" })).toEqual({ kind: "drop", reason: "honeypot" });
    expect(judgeEnquiry({ ...good, elapsed_ms: 400 })).toEqual({ kind: "drop", reason: "too_fast" });
    expect(judgeEnquiry({ ...good, message: "http://a.test http://b.test www.c.test" })).toEqual({ kind: "drop", reason: "links" });
    expect(judgeEnquiry({ ...good, website: "   " }).kind).toBe("store");          // blank honeypot is not a bot
  });
  it("counts links", () => { expect(looksLikeLinkSpam("see https://a.test")).toBe(false); expect(looksLikeLinkSpam("https://a https://b https://c")).toBe(true); });
});

describe("who may post", () => {
  it("keeps only exact https origins", () => {
    expect(allowedOrigins("https://www.a.com.au, http://b.com, https://*.c.com, javascript:x, https://d.com:8443 ,, ")).toEqual(["https://www.a.com.au", "https://d.com:8443"]);
    expect(allowedOrigins(undefined)).toEqual([]);
  });
  it("refuses a missing, different or look-alike origin", () => {
    const allowed = ["https://www.a.com.au"];
    expect(originAllowed("https://www.a.com.au", allowed)).toBe(true);
    for (const o of [null, "", "https://a.com.au", "https://www.a.com.au.evil.test", "http://www.a.com.au", "null"]) expect(originAllowed(o, allowed)).toBe(false);
    expect(originAllowed("https://www.a.com.au", [])).toBe(false);
  });
});

// ---- the route, with the database and the counter replaced
const rpc = vi.fn(); const limits = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/throttle", () => ({ requestIp: async () => "203.0.113.9", withinLimits: (...a: unknown[]) => limits(...a) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
const { POST, GET } = await import("@/app/api/enquiry/route");
const ORIGIN = "https://www.assettap.example";
const post = (body: unknown, h: Record<string, string> = {}, raw?: string) =>
  POST(new Request("https://app.example/api/enquiry", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...h }, body: raw ?? JSON.stringify(body) }));

describe("POST /api/enquiry", () => {
  beforeEach(() => { rpc.mockReset().mockResolvedValue({ error: null }); limits.mockReset().mockResolvedValue(true); process.env.ENQUIRY_ALLOWED_ORIGINS = ORIGIN; });
  it("stores a good enquiry and answers with nothing but ok", async () => {
    const r = await post(good); expect(r.status).toBe(200); expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("cache-control")).toBe("no-store"); expect(r.headers.get("access-control-allow-origin")).toBeNull();
    expect(rpc).toHaveBeenCalledWith("record_website_enquiry", expect.objectContaining({ p_email: "dana@example.com", p_type: "demo", p_equipment: 40 }));
  });
  it("is closed when no origin is configured", async () => { process.env.ENQUIRY_ALLOWED_ORIGINS = ""; expect((await post(good)).status).toBe(503); expect(rpc).not.toHaveBeenCalled(); });
  it("refuses another origin, or none", async () => {
    expect((await post(good, { origin: "https://evil.test" })).status).toBe(403);
    expect((await post(good, { origin: "" })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("refuses a form post, an oversized body, broken JSON and extra fields", async () => {
    expect((await post(good, { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await post(null, {}, JSON.stringify({ ...good, message: "x".repeat(9000) }))).status).toBe(413);
    expect((await post(null, {}, "{not json")).status).toBe(400);
    expect((await post({ ...good, role: "admin" })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("rate limits per address, per e-mail and globally, and refuses when the counter is down", async () => {
    await post(good);
    const rules = limits.mock.calls[0]![0] as { kind: string; max: number }[];
    expect(rules.map((r) => r.kind).sort()).toEqual(["enquiry-all", "enquiry-email", "enquiry-ip"]);
    expect(limits.mock.calls[0]![1]).toEqual({ failClosed: true });
    limits.mockResolvedValue(false);
    const r = await post(good); expect(r.status).toBe(429); expect(r.headers.get("retry-after")).toBe("3600");
    expect(rpc).toHaveBeenCalledTimes(1);   // the second request stored nothing
  });
  it("answers a bot like a person but stores nothing", async () => {
    const r = await post({ ...good, website: "x" }); expect(r.status).toBe(200); expect(await r.json()).toEqual({ ok: true }); expect(rpc).not.toHaveBeenCalled();
  });
  it("never leaks database errors", async () => {
    rpc.mockResolvedValue({ error: { code: "XX000", message: "relation website_enquiries secret detail" } });
    const r = await post(good); expect(r.status).toBe(503); expect(JSON.stringify(await r.json())).not.toMatch(/secret|relation/);
    rpc.mockResolvedValue({ error: { code: "53400", message: "limit" } }); expect((await post(good)).status).toBe(429);
  });
  it("has no GET, PUT or DELETE", async () => { expect((await GET()).status).toBe(405); });
});
