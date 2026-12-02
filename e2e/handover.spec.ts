import { expect, test } from "@playwright/test";
import { assetState, expectNoA11yViolations, idBox, newAsset, newPerson, signIn } from "./support";

// Fresh people each time, so runs at different screen sizes never share sign-in counters or hand-overs.
async function twoColleagues() {
  const giver = { ...(await newPerson("Gina Giver", "ABCD2345", "482915")), pin: "482915" };
  const taker = { ...(await newPerson("Tom Taker", "ABCD2345", "573918")), pin: "573918" };
  return { giver, taker };
}

test.describe("hand-over between colleagues on a phone", () => {
  test("offer, then the colleague signs in and accepts; custody moves and the giver can no longer return it", async ({ page }) => {
    const { giver, taker } = await twoColleagues();
    const a = await newAsset("Hand-over phone");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, giver);
    await page.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    await signIn(page, giver);
    await page.getByRole("button", { name: "Hand over to a colleague" }).click();
    await expectNoA11yViolations(page, "hand-over form");
    await page.getByLabel("Their Employee ID").fill("nobody-here");
    await page.getByRole("button", { name: "Offer it" }).click();
    await expect(page.getByText(/couldn't find a colleague/)).toBeVisible();
    await page.getByLabel("Their Employee ID").fill(taker.ref.toUpperCase());
    await page.getByRole("button", { name: "Offer it" }).click();
    await expect(page.getByRole("heading", { name: "Hand-over offered" })).toBeVisible();
    await expect(page.getByText("Tom Taker")).toBeVisible();                       // the giver confirms who it went to
    await page.getByRole("button", { name: "Done" }).click();

    await signIn(page, giver);                                                    // still theirs, and waiting
    await expect(page.getByText(/Waiting for/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Return" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).last().click();

    await signIn(page, taker);
    await expect(page.getByText(/Gina Giver/)).toBeVisible();
    await expectNoA11yViolations(page, "incoming hand-over");
    await page.getByRole("button", { name: "Accept it" }).click();
    await expect(page.getByRole("heading", { name: "Handed over to you" })).toBeVisible();
    await expect(page.getByText(/This item is now yours/)).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    expect((await assetState(a.id)).events).toEqual(expect.arrayContaining(["collected", "transfer_requested", "transferred"]));

    await signIn(page, giver);                                                    // the giver is not the holder any more
    await expect(page.getByText("Someone else has this item right now.")).toBeVisible();
    await expect(page.getByText("Tom Taker")).toHaveCount(0);
  });

  test("the colleague can say no, and the giver can cancel; nothing moves", async ({ page }) => {
    const { giver, taker } = await twoColleagues();
    const a = await newAsset("Declined phone");
    await page.goto(`/a/${a.qr}`);
    await signIn(page, giver);
    await page.getByRole("button", { name: "Collect" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    for (const outcome of ["decline", "cancel"] as const) {
      await signIn(page, giver);
      await page.getByRole("button", { name: "Hand over to a colleague" }).click();
      await page.getByLabel("Their Employee ID").fill(taker.ref);
      await page.getByRole("button", { name: "Offer it" }).click();
      await page.getByRole("button", { name: "Done" }).click();
      if (outcome === "decline") {
        await signIn(page, taker);
        await page.getByRole("button", { name: "No thanks" }).click();
        await expect(page.getByRole("heading", { name: "Hand-over declined" })).toBeVisible();
      } else {
        await signIn(page, giver);
        await page.getByRole("button", { name: "Cancel the hand-over" }).click();
        await expect(page.getByRole("heading", { name: "Hand-over cancelled" })).toBeVisible();
      }
      await page.getByRole("button", { name: "Done" }).click();
    }
    await signIn(page, giver);
    await expect(page.getByRole("button", { name: "Return" })).toBeVisible();          // still the giver's
  });
});

test.describe("hand-over on the shared tablet", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    const { fixture } = await import("./support");
    await context.addCookies([{ name: "kiosk_device", value: fixture().kioskToken, url: baseURL! }]);
  });

  test("offer from one person's list, accept from the next person's list", async ({ page }) => {
    const { giver, taker } = await twoColleagues();
    const name = `Tablet radio ${Math.random().toString(36).slice(2, 7)}`;
    await newAsset(name);
    await page.goto("/kiosk");
    await signIn(page, giver);
    await page.getByRole("button", { name: new RegExp(name) }).click();                // collect
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    await signIn(page, giver);
    await page.getByRole("button", { name: new RegExp(`Hand over ${name}`) }).click();
    await expectNoA11yViolations(page, "tablet hand-over form");
    await page.getByLabel("Colleague's Employee ID").fill(taker.ref);
    await page.getByRole("button", { name: new RegExp(`Offer ${name}`) }).click();
    await expect(page.getByRole("heading", { name: "Hand-over offered" })).toBeVisible();
    await expect(page.getByText("Tom Taker")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    await signIn(page, taker);
    await expectNoA11yViolations(page, "tablet incoming hand-over");
    await expect(page.getByText(/Gina Giver/)).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`Accept ${name}`) }).click();
    await expect(page.getByRole("heading", { name: "Handed over to you" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    await signIn(page, taker);
    await expect(page.getByRole("button", { name: new RegExp(name) }).first()).toBeVisible();   // now in "Items you hold"
    await expect(page.getByText("Handed to you")).toHaveCount(0);
  });
});
