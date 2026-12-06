import { expect, test } from "@playwright/test";
import { assetState, expectNoA11yViolations, fixture, newAsset, shiftsOff, shiftsOn, signIn } from "./support";

// Changes the shared test facility's shift rules, so it runs on one screen size only and puts things back afterwards.
test.describe("handover overlap: staff choose their shift", () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop", "changes facility-wide settings"); });
  test.afterAll(async () => { await shiftsOff(); });

  test("the label page asks which shift, and the return time follows the choice", async ({ page }) => {
    const times = await shiftsOn();
    const a = await newAsset("Handover phone");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, fixture().staff.alice);
    const group = page.getByRole("group", { name: "Which shift are you working?" });
    await expect(group).toBeVisible();
    await expect(page.getByRole("radio", { name: /Incoming/ })).toBeChecked();      // the incoming shift is assumed
    await expectNoA11yViolations(page, "shift choice");
    await page.getByRole("radio", { name: /Outgoing/ }).check();
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await expect(page.getByText(`Please return it by ${times.outgoingEnds}`)).toBeVisible();
    expect((await assetState(a.id)).status).toBe("checked_out");
  });
});
