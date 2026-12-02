import { expect, test } from "@playwright/test";
import { assetState, expectNoA11yViolations, fixture, newAsset, pinBox, signIn } from "./support";

test.describe("QR label flow", () => {
  test("collect then return, with the facility time zone and no holder shown before sign-in", async ({ page }) => {
    const a = await newAsset("Phone A");
    await page.goto(`/a/${a.qr}`);
    await expect(page.getByRole("heading", { level: 1, name: "Phone A" })).toBeVisible();
    await expect(page.getByText("Sunrise Lodge")).toBeVisible();
    await expect(page.getByText(/held by|checked out/i)).toHaveCount(0);
    await expectNoA11yViolations(page, "QR sign-in step");

    await signIn(page, fixture().staff.alice.credential);
    const hi = page.getByRole("heading", { name: /Hi Alice Nguyen/ });
    await expect(hi).toBeVisible();
    await expect(hi).toBeFocused();                       // B-4: focus follows the step
    await expectNoA11yViolations(page, "QR choose step");
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeFocused();
    await expectNoA11yViolations(page, "QR done step");
    expect((await assetState(a.id)).status).toBe("checked_out");

    await page.getByRole("button", { name: "Done" }).click();
    await signIn(page, fixture().staff.alice.credential);
    await page.getByRole("button", { name: "Return" }).click();
    await expect(page.getByRole("heading", { name: "Returned" })).toBeVisible();
    const s = await assetState(a.id);
    expect(s.status).toBe("available");
    expect(s.open).toBe(0);
  });

  test("someone else sees only that the item is in use", async ({ page }) => {
    const a = await newAsset("Phone B");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, fixture().staff.alice.credential);
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await signIn(page, fixture().staff.bob.credential);
    await expect(page.getByText("Someone else has this item right now.")).toBeVisible();
    await expect(page.getByText("Alice")).toHaveCount(0);
  });

  test("a wrong ID shows an error and puts focus back in the box (B-4)", async ({ page }) => {
    const a = await newAsset("Phone C");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, "nobody-here");
    await expect(page.getByRole("status").filter({ hasText: /./ })).toBeVisible();
    await expect(pinBox(page)).toBeFocused();
  });

  test("an invalid label shows a plain error page", async ({ page }) => {
    await page.goto(`/a/${"x".repeat(40)}`);
    await expect(page.getByRole("heading", { name: "Label not valid" })).toBeVisible();
    await expectNoA11yViolations(page, "invalid label");
  });

  // B-2: the request reaches the server but the reply is lost. The retry key must not be reused for a different action.
  test("a lost Collect reply followed by Report fault records a fault, not a replayed collect (B-2)", async ({ page }) => {
    const a = await newAsset("Phone D");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, fixture().staff.alice.credential);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();

    let calls = 0;
    await page.route("**/a/**", async (route) => {
      if (route.request().method() === "POST" && calls++ === 0) {
        await route.fetch();                   // the server records the collect...
        return route.abort("connectionreset"); // ...but the phone never hears back
      }
      return route.continue();
    });
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByText(/No connection/)).toBeVisible();
    expect((await assetState(a.id)).status).toBe("checked_out");

    await page.getByRole("button", { name: "Report fault", exact: true }).click();
    await page.getByRole("button", { name: "Report fault", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Fault reported" })).toBeVisible();
    const s = await assetState(a.id);
    expect(s.status).toBe("faulty");
    expect(s.events).toContain("fault_reported");
  });

  test("retrying the same action after a lost reply does not count twice (B-2, other direction)", async ({ page }) => {
    const a = await newAsset("Phone F");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, fixture().staff.alice.credential);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();
    let calls = 0;
    await page.route("**/a/**", async (route) => {
      if (route.request().method() === "POST" && calls++ === 0) { await route.fetch(); return route.abort("connectionreset"); }
      return route.continue();
    });
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByText(/No connection/)).toBeVisible();
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    expect((await assetState(a.id)).events.filter((e) => e === "collected")).toHaveLength(1);
  });

  // B-3: a slow reply that arrives after the screen has cleared itself must not show the next person a success.
  test("a late reply after the idle reset is ignored (B-3)", async ({ page }) => {
    const a = await newAsset("Phone E");
    await page.clock.install();
    await page.goto(`/a/${a.qr}`);
    await signIn(page, fixture().staff.alice.credential);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route("**/a/**", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const resp = await route.fetch();
      await gate;
      await route.fulfill({ response: resp });
    });
    await page.getByRole("button", { name: "Collect" }).click();
    await page.clock.fastForward(61_000);
    await expect(pinBox(page)).toBeVisible();              // the screen cleared itself while the request was out
    release();
    await page.waitForTimeout(500);
    await expect(page.getByRole("heading", { name: "Collected" })).toHaveCount(0);
    await expect(pinBox(page)).toBeVisible();
    await expect(page.getByText("Alice")).toHaveCount(0);
  });

  test("the screen warns before clearing itself, and activity keeps it alive (B-4)", async ({ page }) => {
    const a = await newAsset("Phone G");
    await page.clock.install();
    await page.goto(`/a/${a.qr}`);
    await signIn(page, fixture().staff.alice.credential);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();
    await page.clock.fastForward(52_000);
    await expect(page.getByText(/will clear in \d+ seconds/)).toBeVisible();
    await page.keyboard.press("Shift");
    await expect(page.getByText(/will clear in/)).toHaveCount(0);
    await page.clock.fastForward(30_000);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();
  });
});
