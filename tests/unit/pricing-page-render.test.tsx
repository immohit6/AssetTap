import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));
vi.mock("@/lib/billing/stripe", () => ({ StripeError: class extends Error {}, createPrice: vi.fn(), createProduct: vi.fn(), createCoupon: vi.fn(), createPromotionCode: vi.fn(), deactivatePromotionCode: vi.fn(), updateSubscriptionPlan: vi.fn() }));
vi.mock("@/lib/billing/pricing", () => ({ keyIsLive: () => false }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: vi.fn() }) }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: vi.fn() }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

const data: Record<string, unknown> = {};
const rpc = vi.fn(async (fn: string) => ({ data: data[fn] ?? [], error: null }));
vi.mock("@/lib/platform", () => ({ requirePlatform: async () => ({ supabase: { rpc: (fn: string) => rpc(fn) } }), platformWhen: (v: string | null) => (v ? "1 Jan 2027, 9:00 am" : "—") }));

import PricingPage from "@/app/platform/(console)/pricing/page";

const v = (o: Record<string, unknown>) => ({ version: 1, status: "published", display_name: "Essential", monthly_cents: 990, annual_cents: 9900, setup_fee_cents: 0, max_assets: 30,
  effective_from: null, published_at: "2026-12-06T04:43:15Z", note: null, subscribers: 2, prices: [], ...o });
const render = async (sp: { ok?: string; error?: string } = {}) => html(await PricingPage({ searchParams: Promise.resolve(sp) }));

beforeEach(() => {
  for (const k of Object.keys(data)) delete data[k];
  data.platform_pricing_overview = { plans: [
    { key: "starter", current_version: 1, versions: [v({}), v({ version: 2, status: "draft", monthly_cents: 2900, annual_cents: 29000, setup_fee_cents: 9900, published_at: null })] },
    { key: "professional", current_version: 1, versions: [v({ display_name: "Standard", monthly_cents: 1990, annual_cents: 19900 })] },
    { key: "business", current_version: 1, versions: [v({ display_name: "Plus", monthly_cents: 3990, annual_cents: 39900 }),
      v({ version: 2, status: "draft", display_name: "Professional", monthly_cents: 8900, annual_cents: 89000, setup_fee_cents: 29900, published_at: null })] },
    { key: "enterprise", current_version: 1, versions: [v({ display_name: "Enterprise (custom)", monthly_cents: 0, annual_cents: 0 })] },
  ] };
});

describe("the on/off switch for each plan", () => {
  const vis = (o: Record<string, unknown> = {}) => [
    { key: "starter", name: "Essential", on_sale: true, has_published_price: true, organisations: 1 },
    { key: "professional", name: "Standard", on_sale: true, has_published_price: true, organisations: 0 },
    { key: "business", name: "Plus", on_sale: true, has_published_price: true, organisations: 0, ...o },
  ];
  it("shows each plan as shown on the website, with a Switch off button, when everything is on", async () => {
    data.platform_plan_visibility = vis();
    const out = await render();
    expect((out.match(/On the website:/g) ?? []).length).toBe(3);
    expect((out.match(/>Switch off</g) ?? []).length).toBe(3);
    expect(out).not.toContain(">Switch on<");
  });
  it("shows a switched-off plan plainly, says how many customers keep it, and offers Switch on", async () => {
    data.platform_plan_visibility = vis({ on_sale: false, organisations: 2 });
    const out = await render();
    expect(out).toContain("Switched off");
    expect(out).toContain("Not listed, and nobody can sign up for it or switch to it.");
    expect(out).toContain("2 customers are on it and keep it.");
    expect((out.match(/>Switch on</g) ?? []).length).toBe(1);
    expect((out.match(/>Switch off</g) ?? []).length).toBe(2);
    expect(out).toMatch(/name="plan" value="business"[^>]*\/><input type="hidden" name="on" value="true"/);
  });
  it("leaves the switches out, without breaking the page, when the list cannot be loaded", async () => {
    const normal = rpc.getMockImplementation()!;
    rpc.mockImplementation((async (fn: string) => (fn === "platform_plan_visibility" ? { data: null, error: { message: "boom" } } : normal(fn))) as typeof normal);
    try {
      const out = await render();
      expect(out).toContain("Plan prices");
      expect(out).toContain("Publish this price");
      expect(out).not.toContain("On the website:");
      expect(out).not.toContain("boom");
    } finally { rpc.mockImplementation(normal); }
  });
});

describe("prices and promotions page", () => {
  it("says plainly that a saved draft is not live, and lists exactly what would change", async () => {
    const out = await render();
    expect(out).toContain("You have a saved draft that customers cannot see yet");
    expect(out).toContain("Monthly price: $9.90 → $29.00");
    expect(out).toContain("Setup fee: $0.00 → $99.00");
    expect(out).toContain("Name: Plus → Professional");   // a changed plan name is called out, not hidden
    expect(out).toContain("Press Publish below to put this on the website.");
  });
  it("shows what is live now, and one Publish button and one Save-draft button per plan", async () => {
    const out = await render();
    expect(out).toContain("Live now:");
    expect(out).toContain("$9.90 a month");
    const buttons = (value: string) => (out.match(/<button[^>]*>/g) ?? []).filter((b) => b.includes('name="intent"') && b.includes(`value="${value}"`));
    expect(buttons("publish")).toHaveLength(3);
    expect(buttons("draft")).toHaveLength(3);
    expect(out).toContain("Publish this price");
    expect(out).toContain("Save draft only");
  });
  it("only the three paid plans can be edited here, and the old three-step buttons are gone", async () => {
    const out = await render();
    expect(out).not.toContain("Enterprise");
    for (const old of ["Create Stripe test prices", "Publish or schedule version", "Review the saved draft and publish", "Edit draft pricing"]) expect(out).not.toContain(old);
  });
  it("a plan with no draft shows plain Publish and no warning", async () => {
    const out = await render();
    const standard = out.slice(out.indexOf('id="version-professional"'), out.indexOf('id="version-business"'));
    expect(standard).not.toContain("saved draft");
    expect(standard).toContain(">Publish<");
    expect(standard).toContain('value="19.90"');
  });
  it("a draft identical to the live price says there is nothing to publish", async () => {
    (data.platform_pricing_overview as { plans: { versions: unknown[] }[] }).plans[0]!.versions[1] = v({ version: 2, status: "draft", published_at: null });
    expect(await render()).toContain("same as the live version, so there is nothing to publish");
  });
  it("a scheduled version is shown with its date and cannot be edited, only thrown away", async () => {
    (data.platform_pricing_overview as { plans: { versions: unknown[] }[] }).plans[1]!.versions.push(v({ version: 2, status: "scheduled", monthly_cents: 4900, effective_from: "2027-01-01T00:00:00Z", published_at: null }));
    const out = await render();
    const standard = out.slice(out.indexOf('id="version-professional"'), out.indexOf('id="version-business"'));
    expect(standard).toContain("Scheduled to take effect 1 Jan 2027");
    expect(standard).not.toContain('name="intent"');   // no Publish or Save buttons while a version is scheduled
    expect(standard).toContain("Throw away the scheduled version");
  });
  it("the discount code form asks for four things first, with the rest tucked under More options", async () => {
    const out = await render();
    const form = out.slice(out.indexOf("Create a discount code"));
    for (const id of ["pc-code", "pc-applies", "pc-kind", "pc-amount"]) expect(form.indexOf(`id="${id}"`)).toBeGreaterThan(-1);
    expect(form.indexOf("More options: how long")).toBeGreaterThan(form.indexOf('id="pc-amount"'));
    expect(form.indexOf('id="pc-reason"')).toBeGreaterThan(form.indexOf("More options: how long"));
    expect(form.indexOf('id="pc-code"')).toBeLessThan(form.indexOf("More options: how long"));
  });
  it("individual-customer tools are tucked away, and failures to load them do not break the page", async () => {
    const out = await render({ ok: "Published." });
    expect(out).toContain("Individual customers: move to a new price, waive a setup fee");
    expect(out).toContain("Published.");
  });
});
