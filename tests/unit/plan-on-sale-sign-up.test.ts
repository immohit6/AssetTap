import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/auth", () => ({ friendlyDbError: (m: string) => m, getManagerContext: vi.fn() }));

let intent: unknown;
const created: Record<string, unknown>[] = [];
const pending: Record<string, unknown>[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1", user_metadata: { plan_intent: intent } } } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => { if (fn === "set_pending_plan") pending.push(args); return { data: null, error: null }; },
  }),
}));

type Catalogue = { plans: { key: string }[] } | null;
let catalogue: Catalogue = null;
let sale: boolean | null = true;
vi.mock("@/lib/billing/catalogue", () => ({ loadCatalogue: async () => catalogue, planOnSale: async () => sale }));

const startCheckout = vi.fn(async () => ({ ok: false as const, code: "plan_unavailable" as const }));
vi.mock("@/lib/billing/checkout", () => ({
  isPlan: (v: unknown) => v === "starter" || v === "professional" || v === "business",
  isInterval: (v: unknown) => v === "monthly" || v === "annual",
  loadOwner: async () => ({ ok: true, owner: { orgId: "o1", userId: "u1", status: { state: "payment_required", plan_key: "starter", interval: "monthly" }, supabase: {} } }),
  startCheckout: (...a: unknown[]) => (startCheckout as unknown as (...x: unknown[]) => Promise<unknown>)(...a),
  startPortal: vi.fn(),
}));
vi.mock("@/lib/billing/plan-change", () => ({ changePlan: vi.fn() }));
vi.mock("@/lib/consent", () => ({ checkLegalAgreement: async () => "not_needed", applyMarketingChoice: async () => undefined, loadConsentOptions: async () => ({}) }));

import { startPendingOrganisation } from "@/lib/onboarding";
import { checkoutAction } from "@/app/manage/billing/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const wanted = (plan: string) => ({ plan, interval: "annual", at: new Date().toISOString() });
const redirected = async (fn: () => Promise<unknown>) => { try { await fn(); return "no redirect"; } catch (e) { return (e as Error).message.replace("REDIRECT:", ""); } };

beforeEach(() => { created.length = 0; pending.length = 0; catalogue = null; sale = true; startCheckout.mockClear(); });

describe("signing up for a plan that has since been switched off", () => {
  it("starts on a plan that is on sale instead, keeping the billing period the customer chose", async () => {
    intent = wanted("business"); catalogue = { plans: [{ key: "starter" }, { key: "professional" }] };
    await startPendingOrganisation({ rpc: async (fn, args) => { created.push({ fn, ...args }); return { error: null }; } }, intent);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ p_plan: "starter", p_interval: "annual" });
  });
  it("falls back to the first plan on sale when Essential is the one switched off", async () => {
    intent = wanted("starter"); catalogue = { plans: [{ key: "professional" }, { key: "business" }] };
    await startPendingOrganisation({ rpc: async (fn, args) => { created.push({ fn, ...args }); return { error: null }; } }, intent);
    expect(created[0]).toMatchObject({ p_plan: "professional" });
  });
  it("keeps the chosen plan when it is on sale", async () => {
    intent = wanted("business"); catalogue = { plans: [{ key: "starter" }, { key: "business" }] };
    await startPendingOrganisation({ rpc: async (fn, args) => { created.push({ fn, ...args }); return { error: null }; } }, intent);
    expect(created[0]).toMatchObject({ p_plan: "business" });
  });
  it("keeps the chosen plan when the list cannot be read (the payment page checks again before any money is taken)", async () => {
    intent = wanted("business"); catalogue = null;
    await startPendingOrganisation({ rpc: async (fn, args) => { created.push({ fn, ...args }); return { error: null }; } }, intent);
    expect(created[0]).toMatchObject({ p_plan: "business" });
  });
});

describe("choosing a plan on the payment page", () => {
  const choose = (plan: string) => redirected(() => checkoutAction(form({ plan, interval: "annual" })));
  it("does not even record a switched-off plan as the pending choice, and sends the customer back with a plain message", async () => {
    sale = false;
    expect(await choose("business")).toBe("/account/payment?problem=plan_unavailable");
    expect(pending).toHaveLength(0);
  });
  it("records a plan that is on sale as before", async () => {
    sale = true;
    await choose("professional");
    expect(pending).toEqual([{ p_org: "o1", p_plan: "professional", p_interval: "annual" }]);
  });
  it("does not record the choice when the list cannot be read", async () => {
    sale = null;
    await choose("professional");
    expect(pending).toHaveLength(0);
  });
});
