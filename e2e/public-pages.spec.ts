import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support";

for (const [path, label] of [["/", "landing page"], ["/login", "login"], ["/signup", "sign up"], ["/privacy", "privacy"], ["/terms", "terms"],
  ["/forgot-password", "forgot password"], ["/platform/login", "operator sign-in"], ["/help/getting-started", "getting-started guide"], ["/pricing", "pricing"],
  ["/about", "about"], ["/contact", "contact"], ["/for-managers", "for managers"], ["/how-it-works", "how it works"]] as const) {
  test(`${label} has no accessibility violations and no horizontal scroll`, async ({ page }) => {
    await page.goto(path);
    await expectNoA11yViolations(page, label);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// Public pages at the owner's reference widths (Stage 5 responsive check): nothing may scroll sideways.
for (const width of [360, 390, 768, 1440]) {
  test(`public pages do not scroll sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/pricing", "/about", "/contact", "/for-managers", "/how-it-works", "/help/getting-started", "/signup", "/login"]) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  });
}

test("unknown pages show the friendly not-found page (B-8)", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "We can't find that page" })).toBeVisible();
  await expectNoA11yViolations(page, "not found");
});

test("manager pages send signed-out visitors to login", async ({ page }) => {
  await page.goto("/manage");
  await expect(page).toHaveURL(/\/login/);
});

test("banner text in the address is never shown (S-15)", async ({ page }) => {
  await page.goto("/login?error=Your%20account%20is%20locked%20call%201800%20000");
  await expect(page.getByText("account is locked")).toHaveCount(0);
});

test("sign-up asks for name, phone and the password twice, and says when the two passwords differ", async ({ page }) => {
  await page.goto("/signup");
  await expect(page.getByLabel(/full name/i)).toBeVisible();
  await expect(page.getByLabel(/phone/i)).toBeVisible();
  await page.getByLabel(/^password/i).fill("long-enough-password");
  await page.getByLabel(/password again/i).fill("long-enough-passwor");
  await expect(page.getByText(/passwords don't match/i)).toBeVisible();
});

test("the operator portal is not linked from the login page and sends signed-out visitors to its own sign-in", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator('a[href^="/platform"]')).toHaveCount(0);
  await page.goto("/platform/customers");
  await expect(page).toHaveURL(/\/platform\/login/);
  await page.goto("/platform");
  await expect(page).toHaveURL(/\/platform\/login/);
  for (const path of ["/platform/pricing", "/platform/revenue", "/platform/features", "/platform/plans", "/platform/templates", "/platform/email-wording", "/platform/fault-categories", "/platform/grants", "/platform/audit", "/platform/pilots", "/platform/jobs", "/platform/health", "/platform/emergency", "/platform/billing-health", "/platform/organisations/00000000-0000-4000-8000-000000000000"]) {   // money pages: never visible signed out
    await page.goto(path);
    await expect(page).toHaveURL(/\/platform\/login/);
  }
});

test("no free trial is offered on the pricing page", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.getByText(/start (a |your )?(free|test) trial|day card-free trial/i)).toHaveCount(0);
  await expect(page.getByText(/does not offer free trials/i)).toBeAttached();   // inside a collapsed FAQ answer
});
test("the public site and app entry show the same Asset Tap wordmark", async ({ page }) => {
  for (const route of ["/login", "/signup", "/platform/login", "/kiosk"]) {
    await page.goto(route);
    const wordmark = page.locator(".brand-masthead .site-wordmark");
    await expect(wordmark).toHaveText("Asset Tap");
    await expect(wordmark).toHaveCSS("font-weight", "800");
    await expect(wordmark.locator(".site-wordmark-mark")).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator("link[rel='icon']")).toHaveAttribute("href", /^\/icon\.svg(?:\?|$)/);
  }
});
