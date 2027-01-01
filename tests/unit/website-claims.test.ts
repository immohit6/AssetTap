/**
 * Stage 5 guard for the public website: it must not promise what AssetTap does not do, and every internal link must go somewhere real.
 * (Claims audit of 8 Dec 2026; add a term here when the owner decides it must never appear.)
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|ts)$/.test(n) ? [p] : []; });
const files = walk(join(root, "app", "(marketing)"));
const text = files.map((f) => ({ f, t: readFileSync(f, "utf8") }));

describe("public website claims", () => {
  it.each([
    ["docking hardware as available", /docking station|dock(ing)? hardware|\bdock\b/i],
    ["testimonials or customer quotes", /testimonial|"[^"]{20,}"\s*[-—]\s*[A-Z]/],
    ["certifications we do not hold", /ISO ?27001|SOC ?2|HIPAA|certified|accredited/i],
    ["a free trial being offered", /start (your )?free trial|free trial for|try (it )?free/i],
    ["emergency or clinical use", /emergency (alert|notification)|clinical|resident (tracking|record)/i],
    ["hardware being quoted or sold (the pricing page says AssetTap sells none)", /hardware[^.<]{0,40}quoted|quoted[^.<]{0,40}hardware|buy (our )?hardware/i],
    ["SMS alerts", /\bSMS\b|text message alerts/i],
  ])("never mentions %s", (_label, re) => {
    const hits = text.filter(({ t }) => re.test(t)).map(({ f }) => f.replace(root, ""));
    expect(hits).toEqual([]);
  });

  it("every fixed internal link points to a page that exists", () => {
    const missing: string[] = [];
    for (const { f, t } of text) {
      for (const m of t.matchAll(/href=\{?["'`](\/[a-z0-9\-/]*)["'`]/gi)) {
        const path = m[1]!.replace(/\/$/, "") || "/";
        const candidates = [join(root, "app", "(marketing)", path, "page.tsx"), join(root, "app", path, "page.tsx"), join(root, "app", "(marketing)", "page.tsx")];
        const ok = path === "/" ? existsSync(candidates[2]!) : candidates.slice(0, 2).some(existsSync) || existsSync(join(root, "app", path, "route.ts"));
        if (!ok) missing.push(`${f.replace(root, "")} -> ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
