import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support";

test("the style guide has no accessibility violations at every size and is hidden from search", async ({ page, request }) => {
  await page.goto("/design-system");
  await expect(page.getByRole("heading", { level: 1, name: "Design system" })).toBeVisible();
  await expectNoA11yViolations(page, "design system");
  expect(await page.locator('meta[name="robots"]').getAttribute("content")).toMatch(/noindex/);
  expect(await (await request.get("/robots.txt")).text()).toContain("/design-system");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("urgent alerts are announced as alerts and calm ones as status", async ({ page }) => {
  await page.goto("/design-system");
  expect(await page.locator('[data-tone="danger"][role="alert"]').count()).toBeGreaterThan(0);
  expect(await page.locator('[data-tone="success"][role="status"]').count()).toBeGreaterThan(0);
});

test("the error field is announced with its control", async ({ page }) => {
  await page.goto("/design-system");
  const input = page.getByLabel("Employee ID");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription(/already in use/);
});

test("manager menu: seven groups, 44 px touch targets, a Menu button on small screens and a side column on large ones", async ({ page }) => {
  await page.goto("/design-system");
  const sample = page.getByTestId("nav-sample");
  const width = page.viewportSize()!.width;
  if (width >= 1024) {
    const nav = sample.getByRole("navigation", { name: "Main", exact: true });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("list")).toHaveCount(7);
    for (const link of await nav.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  } else {
    const summary = sample.locator("summary");
    await expect(summary).toBeVisible();
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await summary.click();
    const nav = sample.getByRole("navigation", { name: "Main (menu)" });
    await expect(nav.getByRole("list")).toHaveCount(7);
    for (const link of await nav.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await expectNoA11yViolations(page, "design system with the menu open");
  }
});
