import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/auth", () => ({ friendlyDbError: (m: string) => `friendly:${m}` }));

let rpcError: { message: string } | null = null;
let authed = true;
const calls: { fn: string; args: Record<string, unknown> }[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: authed ? { id: "u1" } : null } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { error: rpcError }; },
  }),
}));
let catalogue: { plans: { key: string }[] } | null = null;
vi.mock("@/lib/billing/catalogue", () => ({ loadCatalogue: async () => catalogue }));

import { startPendingOrganisation } from "@/lib/onboarding";
import { detailsAction } from "@/app/account/details/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const redirected = async (fn: () => Promise<unknown>) => { try { await fn(); return "no redirect"; } catch (e) { return (e as Error).message.replace("REDIRECT:", ""); } };
const client = () => ({ rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { error: rpcError }; } });

beforeEach(() => { rpcError = null; authed = true; calls.length = 0; catalogue = null; });

describe("starting: the organisation is created straight away, without asking for names", () => {
  it("creates it on the plan and billing period the customer chose", async () => {
    const r = await startPendingOrganisation(client(), { plan: "professional", interval: "annual", at: new Date().toISOString() });
    expect(r).toEqual({ ok: true });
    expect(calls).toEqual([{ fn: "create_pending_organisation", args: { p_plan: "professional", p_interval: "annual" } }]);
  });
  it("sends no organisation, facility or time zone from the browser: only the plan and period", async () => {
    await startPendingOrganisation(client(), { plan: "business", interval: "monthly", at: new Date().toISOString(), orgName: "Evil", org_id: "x" });
    expect(Object.keys(calls[0]!.args).sort()).toEqual(["p_interval", "p_plan"]);
  });
  it("odd or missing choices mean Essential, monthly", async () => {
    await startPendingOrganisation(client(), { plan: "enterprise", interval: "weekly" });
    await startPendingOrganisation(client(), undefined);
    expect(calls.map((c) => c.args)).toEqual([{ p_plan: "starter", p_interval: "monthly" }, { p_plan: "starter", p_interval: "monthly" }]);
  });
  it("treats 'already belongs to an organisation' as success, so a refresh or a second tab carries on to payment", async () => {
    rpcError = { message: "You already belong to an organisation" };
    expect(await startPendingOrganisation(client(), undefined)).toEqual({ ok: true });
  });
  it("shows a friendly message for any other failure, never the raw database error", async () => {
    rpcError = { message: 'permission denied for table "organizations"' };
    const r = await startPendingOrganisation(client(), undefined);
    expect(r).toEqual({ ok: false, error: 'friendly:permission denied for table "organizations"' });
  });
});

describe("finishing: the details form", () => {
  const good = { orgName: "Sunrise Aged Care", facilityName: "North Wing", timezone: "Australia/Perth" };
  it("saves the names and time zone, then opens the dashboard", async () => {
    expect(await redirected(() => detailsAction({}, form(good)))).toBe("/manage");
    expect(calls).toEqual([{ fn: "complete_organisation_details", args: { p_org_name: "Sunrise Aged Care", p_facility_name: "North Wing", p_timezone: "Australia/Perth" } }]);
  });
  it("sends only the three details: never an organisation id", async () => {
    await redirected(() => detailsAction({}, form({ ...good, org_id: "other", orgId: "other" })));
    expect(Object.keys(calls[0]!.args).sort()).toEqual(["p_facility_name", "p_org_name", "p_timezone"]);
  });
  it("checks every field before calling the database", async () => {
    for (const bad of [{ ...good, orgName: "  " }, { ...good, facilityName: "" }, { ...good, orgName: "x".repeat(121) }, { ...good, timezone: "Mars/Phobos" }]) {
      const r = await detailsAction({}, form(bad));
      expect(r.error).toBeTruthy();
    }
    expect(calls).toHaveLength(0);
  });
  it("sends a signed-out visitor to log in", async () => {
    authed = false;
    expect(await redirected(() => detailsAction({}, form(good)))).toBe("/login");
    expect(calls).toHaveLength(0);
  });
  it("explains 'not authorised' in plain words (already saved, or not the owner) and never shows a raw database error", async () => {
    rpcError = { message: "Not authorised" };
    const r = await detailsAction({}, form(good));
    expect(r.error).toMatch(/already been saved|only the account owner/);
    rpcError = { message: "relation x does not exist" };
    expect((await detailsAction({}, form(good))).error).toBe("friendly:relation x does not exist");
  });
});
