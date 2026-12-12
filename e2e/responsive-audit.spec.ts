/** Stage 10 final audit: the public pages and the style guide at the six widths the programme names. Run once (desktop project) because it sets its own sizes. */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support";

const WIDTHS = [360, 390, 768, 1024, 1440, 1920];
const PAGES = ["/", "/pricing", "/about", "/contact", "/for-managers", "/how-it-works", "/help/getting-started", "/login", "/signup", "/design-system"];

test.describe("responsive audit", () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop", "sets its own viewport sizes"); });
  for (const w of WIDTHS) {
    test(`${w}px: no sideways scroll, no accessibility violations, buttons are at least 44 px tall`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: w < 700 ? 800 : 900 });
      const problems: string[] = [];
      for (const path of PAGES) {
        await page.goto(path);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 0) problems.push(`${path}: ${overflow}px sideways overflow`);
        const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, .btn, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select")]
          .filter((e) => e.offsetParent !== null && !e.closest("[hidden]")).filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => (e.className || e.tagName).toString().slice(0, 40)));
        if (small.length) problems.push(`${path}: ${small.length} control(s) under 44 px (${[...new Set(small)].join(", ")})`);
      }
      expect(problems).toEqual([]);
      for (const path of ["/", "/pricing", "/design-system"]) { await page.goto(path); await expectNoA11yViolations(page, `${path} at ${w}px`); }
    });
  }
  test("rotating a phone keeps the page usable", async ({ page }) => {
    for (const [w, h] of [[390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto("/login");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await expect(page.getByRole("button").first()).toBeVisible();
    }
  });
});

test("slow network (about 400 kbit/s, 400 ms delay): the sign-in page still loads and can be used", async ({ page, browserName }, info) => {
  test.skip(info.project.name !== "desktop" || browserName !== "chromium", "uses the Chromium network emulation");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 25_000 });
  const t0 = Date.now();
  await page.goto("/login", { waitUntil: "load", timeout: 40_000 });
  await expect(page.getByRole("button", { name: /log in/i }).first()).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(15_000);
  await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
});

test("a phone visitor can act on either sample shift after arriving from the hero", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "checks the phone viewport");
  await page.goto("/");
  await page.getByRole("link", { name: "Try a sample shift" }).click();
  const demo = page.getByRole("region", { name: "Try a sample shift." });
  const collect = demo.getByRole("button", { name: "Collect ward phone" });
  await expect(collect).toBeInViewport({ ratio: 1 });
  await collect.click();
  await demo.getByRole("button", { name: "See it at handover" }).click();
  await demo.getByRole("radio", { name: "Manager" }).check();
  await expect(demo.getByText("Overdue", { exact: true })).toBeVisible();
  await demo.getByRole("button", { name: "See the return" }).click();
  await expect(demo.getByText("The next shift", { exact: true })).toBeVisible();
  await demo.getByRole("radio", { name: /Aged care/ }).check();
  await demo.getByRole("radio", { name: "Staff" }).check();
  await expect(demo.getByRole("button", { name: "Collect floor radio" })).toBeVisible();
});

test("the scroll story follows the phone through collection, handover and return", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "sets desktop and mobile viewports");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const story = page.getByRole("region", { name: "Follow one phone through a shift." });
  await story.scrollIntoViewIfNeeded();
  const display = story.locator(".story-sticky");
  const shown = display.locator(".story-screens > .is-active");
  for (const [chapter, status] of [["Collected at the start of the shift", "Collected"], ["Still out at handover", "5 min overdue"], ["Back on the shelf for the next team", "Returned"]] as const) {
    await story.getByRole("heading", { name: chapter }).evaluate(heading => heading.scrollIntoView({ block: "center" }));
    await expect(shown).toContainText(status);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(display.locator(".story-screens > div").first()).toHaveCSS("transition-duration", "0s");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(display).toBeHidden();
  const chapters = story.getByRole("list", { name: "One shared phone through a shift" });
  for (const status of ["Collected", "5 min overdue", "Returned"]) {
    await expect(chapters.getByText(status, { exact: true })).toBeVisible();
  }
});

test("the getting started guide uses a single main landmark and the skip link reaches it", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "checks mobile navigation");
  await page.goto("/help/getting-started");
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await expect(main.getByRole("heading", { level: 2 })).toHaveCount(7);
  await expectNoA11yViolations(page, "getting started guide");
});
