import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { needsPaymentPage } from "@/lib/billing/ended";

const read = (path: string) => readFileSync(path, "utf8");

describe("a cancelled subscription is sent to the payment page", () => {
  it("sends unpaid and cancelled organisations to the payment page", () => {
    expect(needsPaymentPage({ operational: false, billing_status: "none" })).toBe(true);
    expect(needsPaymentPage({ operational: true, billing_status: "cancelled" })).toBe(true);
  });

  it("leaves active, trial, pilot, late-payment and suspended organisations where they are", () => {
    for (const billing_status of ["active", "trialing", "past_due", "suspended"]) {
      expect(needsPaymentPage({ operational: true, billing_status })).toBe(false);
    }
  });

  it("is used by the manager routing, the payment page and nothing else decides it differently", () => {
    expect(read("lib/auth.ts")).toContain("needsPaymentPage(state)");
    const page = read("app/account/payment/page.tsx");
    expect(page).toContain("if (!needsPaymentPage(state)) redirect(\"/manage\")");
    // The old rule bounced every operational organisation back to the dashboard, so a cancelled owner could never restart a plan.
    expect(page).not.toContain("if (state.operational) redirect");
  });

  it("keeps data downloads reachable after cancellation", () => {
    for (const route of ["history", "audit", "reports", "reports/operations", "reports/all-facilities"]) {
      const source = read(`app/manage/${route}/export/route.ts`);
      expect(source, route).toContain("getExportContext");
      expect(source, route).not.toContain("getManagerContext");
    }
  });

  it("no longer tells a cancelled customer that staff can still collect", () => {
    const card = read("components/ActivationCard.tsx");
    const cancelled = card.split("\n").find((line) => line.trim().startsWith("cancelled:")) ?? "";
    expect(cancelled).toContain("Staff cannot collect equipment");
    expect(cancelled).not.toContain("staff can still collect");
    expect(cancelled).toContain("Choose a plan below");
  });
});
