import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePublicCatalogue, requestPublicCatalogue, signupHref } from "../../app/(marketing)/pricing/publicCatalogue";

function fixture() {
  return {
    ok: true, currency: "AUD", tax: "exclusive", mode: "enquiry", catalogue_version: 1,
    trial_days: 30, grace_days: 7, trial_requires_card: false,
    plans: [
      ["business", "Plus", 3990, 39900, 100],
      ["starter", "Essential", 990, 9900, 10],
      ["professional", "Standard", 1990, 19900, 30],
    ].map(([key, name, monthly_cents, annual_cents, active_assets_per_facility]) => ({
      key, name, monthly_cents, annual_cents, active_assets_per_facility,
      version: 1, tax_treatment: "exclusive", staff: "unlimited",
      features: [{ key: "analytics", name: "Analytics", release_status: "roadmap" }],
    })),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("public subscription catalogue", () => {
  it("uses provider amounts, limits and release status, with stable display order", () => {
    const catalogue = parsePublicCatalogue(fixture());
    expect(catalogue?.plans.map(p => [p.key, p.monthly_cents, p.active_assets_per_facility])).toEqual([
      ["starter", 990, 10], ["professional", 1990, 30], ["business", 3990, 100],
    ]);
    expect(catalogue?.plans[0]?.features[0]?.release_status).toBe("roadmap");
  });
  it.each(["enquiry", "test", "live"])("preserves readiness mode %s", mode => {
    expect(parsePublicCatalogue({ ...fixture(), mode })?.mode).toBe(mode);
  });
  it("rejects provider failure, incomplete or duplicate plans and unknown modes", () => {
    const f = fixture();
    expect(parsePublicCatalogue({ ok: false, mode: "enquiry" })).toBeNull();
    expect(parsePublicCatalogue({ ...f, plans: f.plans.slice(1) })).toBeNull();
    expect(parsePublicCatalogue({ ...f, plans: [f.plans[0], f.plans[0], f.plans[2]] })).toBeNull();
    expect(parsePublicCatalogue({ ...f, mode: "unknown" })).toBeNull();
    expect(parsePublicCatalogue({ ...f, trial_requires_card: true })).toBeNull();
    expect(parsePublicCatalogue({ ...f, tax: "inclusive" })).toBeNull();
  });
  it("rejects invalid money, feature availability or unlimited paid assets", () => {
    const f = fixture();
    for (const patch of [{ monthly_cents: 0 }, { annual_cents: 12.5 }, { active_assets_per_facility: null },
      { features: [{ key: "x", name: "X", release_status: "unknown" }] }]) {
      expect(parsePublicCatalogue({ ...f, plans: [{ ...f.plans[0], ...patch }, ...f.plans.slice(1)] })).toBeNull();
    }
  });
  it("creates same-origin signup hints for all plans and intervals", () => {
    for (const key of ["starter", "professional", "business"] as const) {
      for (const interval of ["monthly", "annual"] as const) {
        expect(signupHref(key, interval)).toBe(`/signup?plan=${key}&interval=${interval}`);
      }
    }
  });
  it("falls back without stale local prices when endpoint is absent, fails or returns invalid data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response("{}", { status: 200 })));
    await expect(requestPublicCatalogue()).resolves.toBeNull();
    await expect(requestPublicCatalogue()).resolves.toBeNull();
    await expect(requestPublicCatalogue()).resolves.toBeNull();
  });
  it("requests the same-origin catalogue without cookies and accepts validated responses", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture())));
    vi.stubGlobal("fetch", fetcher);
    await expect(requestPublicCatalogue()).resolves.toMatchObject({ trial_days: 30 });
    expect(fetcher).toHaveBeenCalledWith("/api/plans", expect.objectContaining({ cache: "no-store", credentials: "omit" }));
  });
});
