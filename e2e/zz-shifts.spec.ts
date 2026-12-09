import { expect, test } from "@playwright/test";
import { formatInTimeZone } from "../lib/time";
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
    await expect(group.getByText("Default", { exact: true })).toBeVisible();
    await expect(page.getByText("Return by", { exact: true })).toHaveCount(0);      // preview is a shift end, not a confirmed deadline
    await expectNoA11yViolations(page, "shift choice");
    await page.getByRole("radio", { name: /Outgoing/ }).check();
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    const deadline = page.locator("#staff-return-deadline time");
    await expect(deadline).toHaveText(new RegExp(`^\\d{2} [A-Z][a-z]{2} \\d{4}, ${times.outgoingEnds}$`));
    const confirmedAt = await deadline.getAttribute("datetime");
    expect(confirmedAt).toBeTruthy();
    await expect(deadline).toHaveText(formatInTimeZone(confirmedAt!, "Australia/Melbourne"));
    expect((await assetState(a.id)).status).toBe("checked_out");
  });

  test("the tablet sends the offered double shift and shows its confirmed return date", async ({ page, context, baseURL }) => {
    const times = await shiftsOn();
    const asset = await newAsset("Double shift radio");
    await context.addCookies([{ name: "kiosk_device", value: fixture().kioskToken, url: baseURL! }]);
    await page.clock.install();
    await page.goto("/kiosk");
    await signIn(page, fixture().staff.bob);
    const group = page.getByRole("group", { name: "Which shift are you working?" });
    await group.getByRole("radio", { name: /Outgoing/ }).check();
    await group.getByRole("checkbox", { name: /working a double shift/ }).check();
    await expect(group.getByText(/Double shift ends/)).toContainText(times.incomingEnds);
    await page.getByRole("button", { name: /Double shift radio Collect/ }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeFocused();
    const deadline = page.locator("#staff-return-deadline time");
    await expect(deadline).toHaveText(new RegExp(`, ${times.incomingEnds}$`));
    expect((await assetState(asset.id)).status).toBe("checked_out");
  });

  test("the shared tablet offers the shift handover; each nurse confirms their side once", async ({ page, context, baseURL }) => {
    await shiftsOn();
    await context.addCookies([{ name: "kiosk_device", value: fixture().kioskToken, url: baseURL! }]);
    await page.goto("/kiosk");
    await signIn(page, fixture().staff.alice);
    const card = page.getByRole("region", { name: /Shift handover: Outgoing to Incoming/ });
    await expect(card).toBeVisible();
    await expectNoA11yViolations(page, "kiosk shift handover");
    await card.getByLabel(/Handover note/).fill("Radio 2 needs charging");
    await card.getByRole("button", { name: /I'm finishing \(Outgoing\)/ }).click();
    await expect(card.getByRole("button", { name: /I'm finishing/ })).toHaveCount(0);
    await expect(card.getByText("The outgoing side is already confirmed.")).toBeVisible();
    await page.getByRole("button", { name: /Sign out|Done|Finish/ }).first().click().catch(() => undefined);

    // The next nurse signs in and sees only the side still to confirm.
    await page.goto("/kiosk");
    await signIn(page, fixture().staff.bob);
    const card2 = page.getByRole("region", { name: /Shift handover/ });
    await expect(card2.getByRole("button", { name: /I'm finishing/ })).toHaveCount(0);
    await card2.getByRole("button", { name: /I'm starting \(Incoming\)/ }).click();
    await expect(card2.getByText("Both sides have confirmed this handover. Thank you.")).toBeVisible();
  });
});
