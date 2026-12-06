import { expect, test } from "@playwright/test";
import { dockOff, dockOn, expectNoA11yViolations, fixture, signIn } from "./support";

test.describe("tablet: collect a phone (equipment allocation)", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: "kiosk_device", value: fixture().kioskToken, url: baseURL! }]);
  });
  test.afterEach(async () => { await dockOff(); });

  test("a PCA asks for a phone, sees which one and how long it is held, can cancel, and the hold is not a checkout", async ({ page }) => {
    const tag = Math.random().toString(36).slice(2, 7);
    const pat = await dockOn(tag);
    await page.goto("/kiosk");
    await signIn(page, pat);
    await expect(page.getByRole("heading", { name: /Hi Pat Pca/ })).toBeVisible();
    await expectNoA11yViolations(page, "kiosk with Collect phone");
    await page.getByRole("button", { name: "Collect phone" }).click();
    await expect(page.getByText(new RegExp(`E2E dock phone ${tag}`)).first()).toBeVisible();
    await expect(page.getByText(/Held for you for/)).toBeVisible();
    await expect(page.getByText(/Nothing is recorded until you pick it up/)).toBeVisible();
    await expectNoA11yViolations(page, "kiosk with a reserved phone");
    await page.getByRole("button", { name: /I don't need it/ }).click();
    await expect(page.getByRole("button", { name: "Collect phone" })).toBeVisible();
  });

  test("a colleague scanning the reserved phone's label is told it is for someone else, and the leaving check says what is still out", async ({ page, browser, baseURL }) => {
    const tag = Math.random().toString(36).slice(2, 7);
    const pat = await dockOn(tag);
    await page.goto("/kiosk");
    await signIn(page, pat);
    await page.getByRole("button", { name: "Collect phone" }).click();
    await expect(page.getByText(/Held for you for/)).toBeVisible();
    // Bob scans the phone's label on his own phone while it is held for Pat
    const ctx = await browser.newContext({ baseURL });
    const other = await ctx.newPage();
    await other.goto(`/a/${pat.phone.qr}`);
    await other.getByLabel("Your Employee ID").fill(fixture().staff.bob.ref);
    await other.getByRole("button", { name: "Next" }).click();
    await other.getByLabel("Your 6-digit PIN").fill(fixture().staff.bob.pin);
    await other.getByRole("button", { name: "Continue" }).click();
    await other.getByRole("button", { name: /Collect/ }).first().click();
    await expect(other.getByText(/set aside for (someone else|a colleague)/).first()).toBeVisible();
    await ctx.close();
    // Pat does the leaving check: nothing held, and her request is released
    await page.getByRole("button", { name: /I'm leaving/ }).click();
    await expect(page.getByText(/not holding any equipment/i)).toBeVisible();
  });
});
