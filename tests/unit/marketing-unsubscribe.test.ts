import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ PIN_PEPPER: "test-pepper-0123456789abcdef" }) }));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
const within = vi.fn();
vi.mock("@/lib/throttle", () => ({ requestIp: async () => "203.0.113.9", withinLimits: (...a: unknown[]) => within(...a) }));

import { unsubscribeToken, unsubscribeUrls, verifyUnsubscribeToken } from "@/lib/marketing";
import { POST } from "@/app/api/unsubscribe/route";

const ID = "3b241101-e2bb-4255-8caf-4136c566a962";
const post = (qs: string) => POST(new Request(`https://app.example.test/api/unsubscribe${qs}`, { method: "POST", body: "List-Unsubscribe=One-Click" }));

beforeEach(() => { rpc.mockReset(); within.mockReset(); within.mockResolvedValue(true); rpc.mockResolvedValue({ data: true, error: null }); });

describe("unsubscribe links", () => {
  it("a genuine link names the person, and only this server can make one", () => {
    const t = unsubscribeToken(ID);
    expect(verifyUnsubscribeToken(t)).toBe(ID);
    expect(verifyUnsubscribeToken(unsubscribeToken(ID.toUpperCase()))).toBe(ID);   // case does not matter
  });
  it("a link for one person cannot be changed into a link for another", () => {
    const other = "11111111-2222-4333-8444-555555555555";
    const [, sig] = unsubscribeToken(ID).split(".");
    expect(verifyUnsubscribeToken(`${other}.${sig}`)).toBeNull();
    expect(verifyUnsubscribeToken(`${ID}.${sig!.slice(0, -1)}A`)).toBeNull();
    expect(verifyUnsubscribeToken(`${ID}.`)).toBeNull();
  });
  it("junk, wrong types and oversized input are refused without throwing", () => {
    for (const bad of [undefined, null, 5, {}, [], "", ".", "abc", `${ID}`, `${ID}.${"a".repeat(500)}`, `not-a-uuid-at-all-not-a-uuid-at-all!.x`, "\u0000".repeat(40)])
      expect(verifyUnsubscribeToken(bad as unknown), String(bad)).toBeNull();
    expect(() => unsubscribeToken("nope")).toThrow();
  });
  it("builds the two https addresses a promotional email needs", () => {
    const u = unsubscribeUrls("https://app.example.test/", ID);
    expect(u.page.startsWith("https://app.example.test/unsubscribe?t=")).toBe(true);
    expect(u.oneClick.startsWith("https://app.example.test/api/unsubscribe?t=")).toBe(true);
    expect(decodeURIComponent(u.page.split("t=")[1]!)).toBe(unsubscribeToken(ID));
  });
});

describe("one-tap unsubscribe route", () => {
  it("turns promotional email off for a genuine link, and nothing else", async () => {
    const res = await post(`?t=${encodeURIComponent(unsubscribeToken(ID))}`);
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("marketing_unsubscribe", { p_user: ID });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("refuses a forged, missing or damaged link without touching the database", async () => {
    for (const qs of ["", "?t=", "?t=junk", `?t=${ID}.forged`, `?t=${encodeURIComponent(unsubscribeToken(ID)).slice(0, -2)}`]) {
      expect((await post(qs)).status, qs).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("is rate limited, and refuses when the counter is down (fail closed)", async () => {
    within.mockResolvedValue(false);
    const res = await post(`?t=${encodeURIComponent(unsubscribeToken(ID))}`);
    expect(res.status).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
    expect(within.mock.calls[0]![1]).toEqual({ failClosed: true });
  });
  it("says the service is unavailable, not success, when the database fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "boom" } });
    expect((await post(`?t=${encodeURIComponent(unsubscribeToken(ID))}`)).status).toBe(503);
  });
  it("only POST is offered, so opening the link in a browser or a mail scanner changes nothing", async () => {
    const mod = await import("@/app/api/unsubscribe/route");
    expect(Object.keys(mod).filter((k) => ["GET", "PUT", "PATCH", "DELETE", "HEAD"].includes(k))).toEqual([]);
  });
});
