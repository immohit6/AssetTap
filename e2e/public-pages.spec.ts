import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support";

for (const [path, label] of [["/", "landing page"], ["/login", "login"], ["/signup", "sign up"], ["/privacy", "privacy"], ["/terms", "terms"]] as const) {
  test(`${label} has no accessibility violations and no horizontal scroll`, async ({ page }) => {
    await page.goto(path);
    await expectNoA11yViolations(page, label);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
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
