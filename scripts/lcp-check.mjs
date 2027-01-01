/** Largest Contentful Paint of public pages against a LOCAL `next start` (no network throttling; a lab number, not a field measurement). */
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://localhost:3100";
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) { console.error("Local servers only."); process.exit(1); }
const b = await chromium.launch();
for (const [label, vp] of [["desktop 1440", { width: 1440, height: 900 }], ["phone 390", { width: 390, height: 800 }]]) {
  for (const path of ["/", "/pricing", "/login", "/for-managers"]) {
    const ctx = await b.newContext({ viewport: vp }); const p = await ctx.newPage();
    await p.addInitScript(() => { window.__lcp = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); });
    await p.goto(base + path, { waitUntil: "networkidle" }); await p.waitForTimeout(500);
    console.log(`${label.padEnd(13)} ${path.padEnd(14)} LCP ${Math.round(await p.evaluate(() => window.__lcp))} ms`);
    await ctx.close();
  }
}
await b.close();
