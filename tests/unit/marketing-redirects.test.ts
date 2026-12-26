import { describe, expect, it } from "vitest";
import { marketingOrigin, marketingRedirects } from "@/lib/marketing-redirects";

describe("marketing redirects (one public front door)", () => {
  it("is off when the setting is empty or missing", () => {
    expect(marketingRedirects(undefined)).toEqual([]);
    expect(marketingRedirects("")).toEqual([]);
    expect(marketingRedirects("   ")).toEqual([]);
  });

  it("accepts only a bare https origin", () => {
    expect(marketingOrigin("https://asset-tap.vercel.app")).toBe("https://asset-tap.vercel.app");
    expect(marketingOrigin(" https://Asset-Tap.vercel.app ")).toBe("https://asset-tap.vercel.app");
    expect(marketingOrigin("https://example.com:8443")).toBe("https://example.com:8443");
    for (const bad of [
      "http://asset-tap.vercel.app",           // not https
      "https://asset-tap.vercel.app/",         // trailing slash
      "https://asset-tap.vercel.app/path",     // path
      "https://asset-tap.vercel.app?x=1",      // query
      "https://user:pw@asset-tap.vercel.app",  // credentials
      "https://a.com@evil.com",                // userinfo trick
      "//asset-tap.vercel.app",                // protocol-relative
      "javascript:alert(1)",
      "https://",
      "asset-tap.vercel.app",
      "https://evil.com\\@asset-tap.vercel.app",
    ]) expect(marketingOrigin(bad), bad).toBeNull();
  });

  it("adds no redirects for an unsafe value", () => {
    expect(marketingRedirects("http://asset-tap.vercel.app")).toEqual([]);
    expect(marketingRedirects("https://a.com@evil.com")).toEqual([]);
  });

  it("sends only the public marketing pages, as temporary redirects", () => {
    const r = marketingRedirects("https://asset-tap.vercel.app");
    expect(r.map((x) => x.source)).toEqual(["/", "/about", "/contact", "/pricing", "/how-it-works", "/for-managers", "/help/:path*"]);
    expect(r.every((x) => x.permanent === false)).toBe(true);
    expect(r.every((x) => x.destination.startsWith("https://asset-tap.vercel.app/"))).toBe(true);
  });

  it("never captures an account, staff, platform or legal route", () => {
    const sources = marketingRedirects("https://asset-tap.vercel.app").map((x) => x.source);
    for (const protectedPrefix of ["/login", "/signup", "/manage", "/platform", "/account", "/onboarding", "/a/", "/kiosk", "/terms", "/privacy", "/api"]) {
      expect(sources.some((s) => s === protectedPrefix || s.startsWith(protectedPrefix)), protectedPrefix).toBe(false);
    }
  });
});
