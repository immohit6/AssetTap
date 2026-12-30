import { describe, expect, it, vi } from "vitest";
import { RESEND_ENDPOINT, resendPayload, resendSender } from "@/lib/notifications/resend";
import type { Message } from "@/lib/notifications/templates";

const base: Message = {
  to: "manager@example.test", subject: "Phone 3 is overdue", text: "Hello", idempotencyKey: "assettap-notification-42",
  stream: "staff", from: { email: "alerts@mail.assettap.test", name: "AssetTap Alerts" }, replyTo: "support@assettap.test",
};
const ok = () => vi.fn(async () => new Response(JSON.stringify({ id: "em_1" }), { status: 200 }));

describe("resendPayload", () => {
  it("sends from the stream's address, to one person, as plain text, with the reply-to", () => {
    expect(resendPayload(base)).toEqual({
      from: '"AssetTap Alerts" <alerts@mail.assettap.test>', to: ["manager@example.test"], subject: "Phone 3 is overdue", text: "Hello", reply_to: "support@assettap.test",
    });
  });
  it("refuses a message with no sender address, or a malformed recipient", () => {
    expect(() => resendPayload({ ...base, from: undefined })).toThrow(/no_from/);
    expect(() => resendPayload({ ...base, to: "not an email" })).toThrow(/bad_to/);
    expect(() => resendPayload({ ...base, to: "a@b.test, c@d.test" })).toThrow(/bad_to/);
  });
  it("cannot be tricked into a forged From header by the display name", () => {
    const p = resendPayload({ ...base, from: { email: "alerts@mail.assettap.test", name: 'Evil" <ceo@bank.test>\r\nBcc: x@y.test' } });
    expect(p.from).toBe('"Evil ceo@bank.test Bcc: x@y.test" <alerts@mail.assettap.test>');
  });
  it("adds one-tap unsubscribe headers to promotions, and refuses a promotion without both links", () => {
    const promo: Message = { ...base, stream: "promotion", unsubscribeUrl: "https://app.test/unsubscribe?t=1", unsubscribeOneClickUrl: "https://app.test/api/unsubscribe?t=1" };
    expect(resendPayload(promo).headers).toEqual({ "List-Unsubscribe": "<https://app.test/api/unsubscribe?t=1>, <https://app.test/unsubscribe?t=1>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(() => resendPayload({ ...promo, unsubscribeOneClickUrl: undefined })).toThrow(/no_unsubscribe/);
    expect(resendPayload(base).headers).toBeUndefined();   // staff alerts carry no marketing headers
  });
});

describe("resendSender", () => {
  it("posts to Resend with the key and the queue's idempotency key, so a repeat is delivered once", async () => {
    const f = ok();
    await resendSender("re_test_0123456789", f as unknown as typeof fetch).send(base);
    const [url, init] = f.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe(RESEND_ENDPOINT);
    expect(init.method).toBe("POST");
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer re_test_0123456789");
    expect(h["Idempotency-Key"]).toBe("assettap-notification-42");
    expect(JSON.parse(String(init.body)).to).toEqual(["manager@example.test"]);
  });
  it("throws on any refusal or network failure (the queue keeps the message and retries), without the key or the reply text", async () => {
    const refused = vi.fn(async () => new Response(JSON.stringify({ name: "validation_error", message: "domain re_secret not verified" }), { status: 403 }));
    const err = await resendSender("re_test_0123456789", refused as unknown as typeof fetch).send(base).catch((e: Error) => e);
    expect(String(err)).toContain("resend 403 validation_error");
    expect(String(err)).not.toContain("re_test_0123456789");
    expect(String(err)).not.toContain("not verified");
    const down = vi.fn(async () => { throw new Error("ECONNRESET"); });
    await expect(resendSender("re_test_0123456789", down as unknown as typeof fetch).send(base)).rejects.toThrow(/network/);
  });
  it("never calls Resend for a message it refuses", async () => {
    const f = ok();
    await expect(resendSender("re_test_0123456789", f as unknown as typeof fetch).send({ ...base, from: undefined })).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});

vi.mock("server-only", () => ({}));
describe("configuredSender", () => {
  it("is off until a Resend key is set, and ignores a value that is not one", async () => {
    const { configuredSender } = await import("@/lib/notifications/sender");
    const before = process.env.RESEND_API_KEY;
    try {
      delete process.env.RESEND_API_KEY;
      expect(configuredSender()).toBeNull();
      process.env.RESEND_API_KEY = "not-a-key";
      expect(configuredSender()).toBeNull();
      // Built at run time so the secret scanner does not read a fake key as a real one.
      process.env.RESEND_API_KEY = ["re", "x".repeat(16)].join("_");
      expect(configuredSender()).not.toBeNull();
    } finally {
      if (before === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = before;
    }
  });
});
