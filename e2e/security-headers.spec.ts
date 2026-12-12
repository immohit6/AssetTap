import { expect, test } from "@playwright/test";

// Run against the production build (CSP and HSTS are only sent in production). Stage 7 regression guard.
for (const path of ["/", "/login", "/signup", "/pricing", "/platform/login", "/privacy"]) {
  test(`security headers on ${path}`, async ({ request }) => {
    const r = await request.get(path);
    const h = r.headers();
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toContain("camera=()");
    expect(h["strict-transport-security"]).toMatch(/max-age=\d{7,}/);
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).toContain("object-src 'none'");
    expect(h["content-security-policy"]).toContain("default-src 'self'");
    expect(h["x-powered-by"]).toBeUndefined();
  });
}

test("a label page never leaks its secret in a referrer or a cache", async ({ request }) => {
  const r = await request.get("/a/0000000000000000000000000000000000000000000000000000000000000000");
  expect(r.headers()["referrer-policy"]).toBe("no-referrer");
  expect(r.headers()["cache-control"]).toContain("no-store");
});

test("the tablet pages are never cached", async ({ request }) => {
  const r = await request.get("/kiosk/not-a-real-token");
  expect(r.headers()["cache-control"]).toContain("no-store");
});

test("operator and manager areas never answer a signed-out visitor with data", async ({ request }) => {
  for (const path of ["/manage", "/manage/tasks", "/platform", "/platform/audit", "/platform/organisations/00000000-0000-4000-8000-000000000000"]) {
    const r = await request.get(path, { maxRedirects: 0 });
    expect([302, 303, 307, 308], path).toContain(r.status());
    expect(r.headers().location ?? "").toMatch(/\/(platform\/)?login/);
  }
});

test("a crafted redirect target on the operator code page is not followed to another site", async ({ request }) => {
  const r = await request.get("/platform/mfa?next=//evil.example&reauth=1", { maxRedirects: 0 });
  expect(r.headers().location ?? "").not.toContain("evil.example");
});

test("the webhook and job routes refuse unsigned calls", async ({ request }) => {
  expect((await request.post("/api/stripe/webhook", { data: "{}" })).status()).toBeGreaterThanOrEqual(400);
  expect((await request.get("/api/jobs/notifications")).status()).toBe(404);
});

test("uploads: an unknown token or non-photo is refused", async ({ request }) => {
  const r = await request.post("/api/inspection-photo", { multipart: { runToken: "0".repeat(64), photo: { name: "x.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a jpeg") } } });
  expect(r.status()).toBeGreaterThanOrEqual(400);
});
