import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";

vi.mock("server-only", () => ({}));

import PlanComparison from "@/app/(marketing)/pricing/PlanComparison";
import { parsePublicCatalogue } from "@/lib/billing/public-catalogue";

// What the server sends: the same shape GET /api/plans returns, validated the same way the browser validates it.
const catalogue = parsePublicCatalogue({
  ok: true, currency: "AUD", tax: "exclusive", mode: "enquiry", catalogue_version: 1, trial_days: 0, grace_days: 7, trial_requires_card: false,
  plans: [
    { key: "starter", name: "Essential", version: 1, status: "published", display_order: 1, assets_unlimited: false, billing_available: false,
      monthly_cents: 990, annual_cents: 9900, setup_fee_cents: 0, active_assets_per_facility: 30, tax_treatment: "exclusive", staff: "unlimited", features: [] },
  ],
});

describe("pricing page first paint", () => {
  it("the validator accepts the server-built catalogue", () => {
    expect(catalogue).not.toBeNull();
  });

  it("shows prices in the very first HTML when the server supplies the plans (no loading flash)", () => {
    const out = html(<PlanComparison contactEmail="hello@example.com" initialCatalogue={catalogue} />);
    expect(out).toContain("Essential");
    expect(out).toContain("$9.90");
    expect(out).not.toContain("Loading current subscription plans");
  });

  it("falls back to loading in the browser when the server could not supply the plans", () => {
    const out = html(<PlanComparison contactEmail="hello@example.com" initialCatalogue={null} />);
    expect(out).toContain("Loading current subscription plans");
    expect(out).not.toContain("$9.90");
  });
});
