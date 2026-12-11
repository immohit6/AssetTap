import { expect, test } from "@playwright/test";

const published = {
  ok: true,
  currency: "AUD",
  tax: "exclusive",
  catalogue_version: 2,
  trial_days: 0,
  grace_days: 7,
  trial_requires_card: false,
  plans: [
    {
      key: "business", name: "Sample Plus", version: 2, status: "published", display_order: 1, assets_unlimited: true, billing_available: true, monthly_cents: 7500, annual_cents: 73000,
      setup_fee_cents: 19000, active_assets_per_facility: null, tax_treatment: "exclusive", staff: "unlimited",
      features: [
        { key: "board", name: "Live equipment board", release_status: "enabled" },
        { key: "analytics", name: "Planned analytics", release_status: "roadmap" },
      ],
    },
    {
      key: "starter", name: "Sample Essential", version: 1, status: "published", display_order: 2, assets_unlimited: false, billing_available: false, monthly_cents: 2000, annual_cents: 20000,
      setup_fee_cents: 0, active_assets_per_facility: 30, tax_treatment: "exclusive", staff: "unlimited", features: [],
    },
  ],
};

test("uses the published catalogue order, amounts and selected checkout intent", async ({ page }) => {
  await page.route("**/api/plans", route => route.fulfill({ json: { ...published, mode: "test" } }));
  await page.goto("/pricing");
  const plus = page.getByRole("article", { name: "Sample Plus" });
  await expect(page.getByRole("article").first()).toHaveAccessibleName("Sample Plus");
  await expect(page.getByRole("link", { name: "Enquire about Sample Essential" })).toBeVisible();
  await expect(plus).toContainText("Unlimited active items per facility");
  await expect(plus).toContainText("$190.00 one-off setup fee");
  await expect(plus).toContainText("Live equipment board");
  await expect(plus).toContainText("Planned analytics — not yet available");
  const added = plus.getByRole("heading", { name: "What Sample Plus adds" }).locator("..");
  await expect(added).toContainText("Compared with Sample Essential");
  await expect(added).toContainText("Live equipment board");
  await expect(added).toContainText("up from 30");
  await expect(added).toContainText("$55.00 more per facility / month");
  await expect(added).not.toContainText("Planned analytics");
  await expect(page.getByText("Test environment. No real charges.")).toBeVisible();
  await expect(page.getByText("Prices in AUD excluding GST.")).toBeVisible();

  await page.getByLabel("Items you share at one facility").fill("40");
  await expect(plus.getByText("Fits your equipment count")).toBeVisible();
  await page.getByRole("link", { name: "Sample Plus", exact: true }).click();
  await expect(page).toHaveURL(/#plan-business$/);
  await page.getByRole("button", { name: "Annual", exact: true }).click();
  await expect(plus).toContainText("$730.00 per facility / year");
  await expect(plus).toContainText("$60.83 per month equivalent");
  await expect(added).toContainText("$530.00 more per facility / year");
  const choose = plus.getByRole("link", { name: "Choose (test) Sample Plus" });
  await expect(choose).toHaveAttribute("href", "/signup?plan=business&interval=annual");
  await choose.click();
  await expect(page).toHaveURL(/\/signup\?plan=business&interval=annual$/);
  await expect(page.getByRole("heading", { name: "Create manager account" })).toBeVisible();
});

test("enquiry mode presents enquiries and unavailable plans have a single fallback", async ({ page }) => {
  await page.route("**/api/plans", route => route.fulfill({ json: { ...published, mode: "enquiry" } }), { times: 1 });
  await page.goto("/pricing");
  await expect(page.getByRole("link", { name: "Enquire about Sample Plus" })).toHaveAttribute("href", /^mailto:/);
  await expect(page.getByRole("link", { name: /^Choose/ })).toHaveCount(0);
  // The page arrives with the plans already in it (built on the server), so a failed quiet refresh in the browser must not blank them.
  await page.route("**/api/plans", route => route.fulfill({ status: 503, json: { ok: false } }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Plans temporarily unavailable" })).toHaveCount(0);
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(page.getByText("Loading current subscription plans…")).toHaveCount(0);
});
