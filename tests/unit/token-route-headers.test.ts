import { describe, it, expect } from "vitest";
import nextConfig, { TOKEN_PAGE_HEADERS } from "@/next.config";

// Audit finding 15: only /a/<token> itself was protected; its sub-pages (tasks, inspect) and the kiosk enrolment link leaked the token via Referer
// and could be cached or indexed.
describe("token-bearing routes", () => {
  it("covers every page under a QR label and every kiosk page, not just the first segment", async () => {
    const rules = await nextConfig.headers!();
    const sources = rules.map((r) => r.source);
    expect(sources).toContain("/a/:path*");
    expect(sources).toContain("/kiosk/:path*");
    expect(sources).not.toContain("/a/:token");             // the single-segment rule is the defect
    for (const src of ["/a/:path*", "/kiosk/:path*"]) {
      const h = Object.fromEntries(rules.find((r) => r.source === src)!.headers.map((x) => [x.key, x.value]));
      expect(h["Referrer-Policy"]).toBe("no-referrer");
      expect(h["Cache-Control"]).toMatch(/no-store/);
      expect(h["Cache-Control"]).toMatch(/private/);
      expect(h["X-Robots-Tag"]).toMatch(/noindex/);
    }
  });
  it("comes after the site-wide rule so it wins", async () => {
    const rules = await nextConfig.headers!();
    expect(rules.findIndex((r) => r.source === "/a/:path*")).toBeGreaterThan(rules.findIndex((r) => r.source === "/:path*"));
    expect(TOKEN_PAGE_HEADERS.length).toBe(3);
  });
});
