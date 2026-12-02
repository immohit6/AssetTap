import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, fixture, newAsset, signIn } from "./support";

test.describe("shared tablet", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: "kiosk_device", value: fixture().kioskToken, url: baseURL! }]);
  });

  test("not set up without the device cookie", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL });
    const page = await ctx.newPage();
    await page.goto("/kiosk");
    await expect(page.getByRole("heading", { name: "This tablet isn't set up" })).toBeVisible();
    await ctx.close();
  });

  test("sign in, collect, see confirmation, then the screen clears for the next person", async ({ page }) => {
    const name = `Kiosk radio ${Math.random().toString(36).slice(2, 8)}`;   // unique, so earlier runs never collide
    await newAsset(name);
    await page.clock.install();
    await page.goto("/kiosk");
    await expectNoA11yViolations(page, "kiosk sign-in");
    await signIn(page, fixture().staff.bob.credential);
    await expect(page.getByRole("heading", { name: /Hi Bob Smith/ })).toBeFocused();
    await expectNoA11yViolations(page, "kiosk item list");
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await page.clock.fastForward(5_000);
    await expect(page.getByLabel(/Employee ID or PIN/)).toBeVisible();
    await expect(page.getByText("Bob")).toHaveCount(0);
  });

  test("idle sign-in clears after 30 seconds with a warning first", async ({ page }) => {
    await page.clock.install();
    await page.goto("/kiosk");
    await signIn(page, fixture().staff.alice.credential);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();
    await page.clock.fastForward(22_000);
    await expect(page.getByText(/will clear in \d+ seconds/)).toBeVisible();
    await page.clock.fastForward(9_000);
    await expect(page.getByLabel(/Employee ID or PIN/)).toBeVisible();
    await expect(page.getByText("Alice")).toHaveCount(0);
  });
});
