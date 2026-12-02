import { describe, expect, it } from "vitest";
import { clientIpFromHeaders } from "@/lib/ip";

const h = (m: Record<string, string>) => (name: string) => m[name] ?? null;

describe("clientIpFromHeaders", () => {
  it("uses the right-most x-forwarded-for entry, so a spoofed left-most value cannot pick the bucket", () => {
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.9" }))).toBe("203.0.113.9");
  });
  it("works with a single value and trims whitespace", () => {
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "  203.0.113.9 " }))).toBe("203.0.113.9");
  });
  it("falls back to x-real-ip, then null", () => {
    expect(clientIpFromHeaders(h({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIpFromHeaders(h({}))).toBeNull();
    expect(clientIpFromHeaders(h({ "x-forwarded-for": " , " }))).toBeNull();
  });
  it("caps absurdly long values", () => {
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "a".repeat(500) }))!.length).toBe(64);
  });
});
