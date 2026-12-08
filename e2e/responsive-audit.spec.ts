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
