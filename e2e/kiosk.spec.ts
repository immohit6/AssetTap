import { expect, test } from "@playwright/test";
import { enableBadge, expectNoA11yViolations, fixture, idBox, newAsset, newPerson, pinBox, signIn } from "./support";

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
    await signIn(page, fixture().staff.bob);
    await expect(page.getByRole("heading", { name: /Hi Bob Smith/ })).toBeFocused();
    await expectNoA11yViolations(page, "kiosk item list");
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
    await page.clock.fastForward(5_000);
    await expect(idBox(page)).toBeVisible();
    await expect(page.getByText("Bob")).toHaveCount(0);
  });

  test("idle sign-in clears after 30 seconds with a warning first", async ({ page }) => {
    await page.clock.install();
    await page.goto("/kiosk");
    await signIn(page, fixture().staff.alice);
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();
    await page.clock.fastForward(22_000);
    await expect(page.getByText(/will clear in \d+ seconds/)).toBeVisible();
    await page.clock.fastForward(9_000);
    await expect(idBox(page)).toBeVisible();
    await expect(page.getByText("Alice")).toHaveCount(0);
  });

  test("the optional PIN keypad clears masked entry for the next person", async ({ page }) => {
    const person = fixture().staff.alice;
    await page.goto("/kiosk");
    await idBox(page).fill(person.ref);
    await page.getByRole("button", { name: "Next" }).click();
    const pin = pinBox(page);
    await expect(pin).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Use on-screen keypad" }).click();
    const keypad = page.getByRole("group", { name: "Numeric PIN keypad" });
    await keypad.getByRole("button", { name: "0", exact: true }).click();
    await keypad.getByRole("button", { name: "Delete digit" }).click();
    for (const digit of person.pin) await keypad.getByRole("button", { name: digit, exact: true }).click();
    await expect(pin).toHaveValue(person.pin);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: /Hi Alice/ })).toBeVisible();
    await page.getByRole("button", { name: "Finish", exact: true }).first().click();
    await expect(idBox(page)).toHaveValue("");
    await expect(keypad).toHaveCount(0);
  });

  test("a typo-prone colleague is limited on their own, and the next person still signs in (S-2)", async ({ page }) => {
    const typist = { ref: (await newPerson("Terry Typo", "ABCD2345", "482915")).ref, pin: "482915" };   // a fresh person, so runs never share counters
    await page.goto("/kiosk");
    for (let i = 0; i < 5; i++) {
      await signIn(page, { ref: typist.ref, pin: `10000${i}` });
      await expect(page.getByRole("status").filter({ hasText: /didn't work|Too many/ })).toBeVisible();
      await page.getByRole("button", { name: "Not me / change ID" }).click();
    }
    await signIn(page, typist);
    await expect(page.getByRole("status").filter({ hasText: /Too many attempts for that ID/ })).toBeVisible();
    await page.getByRole("button", { name: "Not me / change ID" }).click();
    await signIn(page, fixture().staff.bob);
    await expect(page.getByRole("heading", { name: /Hi Bob Smith/ })).toBeVisible();
  });

  test("first-time setup works at the tablet too", async ({ page }) => {
    const p = await newPerson("Kim Kiosk", "KMNP6789");
    await page.goto("/kiosk");
    await page.getByRole("button", { name: "First time? Set up my PIN" }).click();
    await page.getByLabel("Employee ID").fill(p.ref);
    await page.getByLabel(/Setup code/).fill("KMNP-6789");
    await page.getByLabel("Choose a 6-digit PIN").fill("573819");
    await page.getByLabel("Type the PIN again").fill("573819");
    await page.getByRole("button", { name: "Save my PIN" }).click();
    await expect(page.getByText("Your PIN is set.")).toBeVisible();
    await page.getByRole("button", { name: "Sign in now" }).click();
    await signIn(page, { ref: p.ref, pin: "573819" });
    await expect(page.getByRole("heading", { name: /Hi Kim Kiosk/ })).toBeVisible();
  });
});

test.describe("shared tablet: tap your badge", () => {
  const BADGE = "04A1B2C3D4E5F6";
  test.beforeEach(async ({ context, baseURL }) => {
    await enableBadge("bob", BADGE);
    await context.addCookies([{ name: "kiosk_device", value: fixture().kioskToken, url: baseURL! }]);
  });

  test("badge then PIN signs in and collects; a USB reader types the number and presses Enter", async ({ page }) => {
    const name = `Badge radio ${Math.random().toString(36).slice(2, 8)}`;
    await newAsset(name);
    await page.goto("/kiosk");
    await expectNoA11yViolations(page, "kiosk sign-in with badge option");
    await page.getByRole("button", { name: "Tap your badge instead" }).click();
    const badgeBox = page.getByLabel("Tap your badge on the reader");
    await expect(badgeBox).toBeFocused();
    await expectNoA11yViolations(page, "kiosk badge step");
    await badgeBox.fill("04:a1:b2:c3:d4:e5:f6");
    await badgeBox.press("Enter");
    await expect(page.getByText("Signing in with your")).toBeVisible();
    await pinBox(page).fill(fixture().staff.bob.pin);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: /Hi Bob Smith/ })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name: "Collected" })).toBeVisible();
  });

  test("a good badge with a wrong PIN, and an unknown badge, get the same answer and no one is signed in", async ({ page }) => {
    await page.goto("/kiosk");
    await page.getByRole("button", { name: "Tap your badge instead" }).click();
    await page.getByLabel("Tap your badge on the reader").fill(BADGE);
    await page.getByRole("button", { name: "Next" }).click();
    await pinBox(page).fill("000000");
    await page.getByRole("button", { name: "Continue" }).click();
    const wrongPin = await page.getByRole("status").filter({ hasText: /badge or PIN/ }).innerText();
    await page.getByRole("button", { name: "Not me / change ID" }).click();
    await page.getByRole("button", { name: "Tap your badge instead" }).click();
    await page.getByLabel("Tap your badge on the reader").fill("DEADBEEF99");
    await page.getByRole("button", { name: "Next" }).click();
    await pinBox(page).fill(fixture().staff.bob.pin);
    await page.getByRole("button", { name: "Continue" }).click();
    const unknown = await page.getByRole("status").filter({ hasText: /badge or PIN/ }).innerText();
    expect(unknown).toBe(wrongPin);
    await expect(page.getByRole("heading", { name: /Hi / })).toHaveCount(0);
  });

  test("something that is not a badge number is refused on the spot", async ({ page }) => {
    await page.goto("/kiosk");
    await page.getByRole("button", { name: "Tap your badge instead" }).click();
    await page.getByLabel("Tap your badge on the reader").fill("hello");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("That didn't read as a badge")).toBeVisible();
    await page.getByRole("button", { name: "Use my Employee ID instead" }).click();
    await expect(idBox(page)).toBeVisible();
  });
});
