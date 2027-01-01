import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT ?? 54399}`;

export interface Person { name: string; ref: string; pin: string }
export interface Fixture { orgId: string; facilityId: string; kioskToken: string; staff: { alice: Person; bob: Person } }
export const fixture = (): Fixture => JSON.parse(readFileSync(join(__dirname, ".fixture.json"), "utf8"));

/** A fresh asset for each test, so tests never depend on each other's custody. */
export async function newAsset(name = "Test phone"): Promise<{ id: string; qr: string }> {
  const r = await fetch(`${STUB}/__asset`, { method: "POST", body: JSON.stringify({ name }) });
  return r.json();
}
export async function assetState(id: string): Promise<{ status: string; open: number; events: string[] }> {
  return (await fetch(`${STUB}/__asset?id=${id}`)).json();
}

/** Switches badge sign-in on for the test facility and gives one of the two fixture people a badge (number already upper-case hex). The stack looks the person up itself. */
export async function enableBadge(who: "alice" | "bob", badge: string): Promise<void> {
  await fetch(`${STUB}/__badge`, { method: "POST", body: JSON.stringify({ who, badge }) });
}

/** Fails the test on any WCAG 2.x A/AA violation (and best-practice rules axe considers certain). */
export async function expectNoA11yViolations(page: Page, label: string) {
  // Let short entrance animations finish first: mid-fade text (for example the home page's shift walkthrough, which starts at 78% opacity)
  // reads as low contrast and made this check pass or fail by timing. Endless animations are skipped so this can never hang.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
    .map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const summary = r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, `accessibility problems on ${label}`).toEqual([]);
}

export const idBox = (page: Page) => page.getByLabel("Your Employee ID");
export const pinBox = (page: Page) => page.getByLabel("Your 6-digit PIN");

/** Two steps: Employee ID, then PIN. */
export async function signIn(page: Page, who: { ref: string; pin: string }) {
  await idBox(page).fill(who.ref);
  await page.getByRole("button", { name: "Next" }).click();
  await pinBox(page).fill(who.pin);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** A person with a manager-issued setup code but no PIN yet. */
/** With a `pin` the person can already sign in (used for tests that need a throw-away colleague). */
export async function newPerson(name: string, code: string, pin?: string): Promise<{ ref: string }> {
  const r = await fetch(`${STUB}/__person`, { method: "POST", body: JSON.stringify({ name, code, pin }) });
  return r.json();
}

/** Equipment allocation for one test: a PCA with a PIN and a one-phone PCA pool. Call `dockOff()` afterwards so other tests see an untouched facility. */
export async function dockOn(tag: string): Promise<{ ref: string; pin: string; phone: { id: string; qr: string } }> {
  return (await fetch(`${STUB}/__dock`, { method: "POST", body: JSON.stringify({ tag }) })).json();
}
export async function dockOff(): Promise<void> {
  await fetch(`${STUB}/__dock`, { method: "POST", body: JSON.stringify({ off: true }) });
}

/** Two overlapping shifts around now (a handover), end-of-shift rule. Returns the local end times as HH:MM. */
export async function shiftsOn(): Promise<{ outgoingEnds: string; incomingEnds: string }> {
  return (await fetch(`${STUB}/__shifts`, { method: "POST", body: "{}" })).json();
}
export async function shiftsOff(): Promise<void> {
  await fetch(`${STUB}/__shifts`, { method: "POST", body: JSON.stringify({ off: true }) });
}
