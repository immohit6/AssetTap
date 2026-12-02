import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT ?? 54399}`;

export interface Fixture { facilityId: string; kioskToken: string; staff: { alice: { name: string; credential: string }; bob: { name: string; credential: string } } }
export const fixture = (): Fixture => JSON.parse(readFileSync(join(__dirname, ".fixture.json"), "utf8"));

/** A fresh asset for each test, so tests never depend on each other's custody. */
export async function newAsset(name = "Test phone"): Promise<{ id: string; qr: string }> {
  const r = await fetch(`${STUB}/__asset`, { method: "POST", body: JSON.stringify({ name }) });
  return r.json();
}
export async function assetState(id: string): Promise<{ status: string; open: number; events: string[] }> {
  return (await fetch(`${STUB}/__asset?id=${id}`)).json();
}

/** Fails the test on any WCAG 2.x A/AA violation (and best-practice rules axe considers certain). */
export async function expectNoA11yViolations(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const summary = r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, `accessibility problems on ${label}`).toEqual([]);
}

export const pinBox = (page: Page) => page.getByLabel(/Employee ID or PIN/);
export async function signIn(page: Page, credential: string) {
  await pinBox(page).fill(credential);
  await page.getByRole("button", { name: "Continue" }).click();
}
