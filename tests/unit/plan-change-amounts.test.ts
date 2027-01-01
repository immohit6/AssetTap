/** How plan change amounts are shown: every figure on the screen must add up (owner request, 1 Jan 2027). */
import { describe, expect, it } from "vitest";
import { describePlanChange, monthlyTotalCents, priceWithPeriod, signedMoney } from "@/lib/billing/plan-change-amounts";

const row = (o: Partial<Parameters<typeof describePlanChange>[0]>) => ({
  old_price_cents: 2900, new_price_cents: 4900, old_interval: "monthly", new_interval: "monthly", quantity: 1, monthly_revenue_change_cents: 2000, ...o,
});

describe("plan change amounts", () => {
  it("names the billing period of each price, so a monthly price is never set against a yearly one without saying so", () => {
    expect(priceWithPeriod(2900, "monthly")).toBe("$29.00 a month");
    expect(priceWithPeriod(49000, "annual")).toBe("$490.00 a year");
    expect(priceWithPeriod(2900, null)).toBe("$29.00 a month");
  });
  it("shows a change with its sign", () => {
    expect([signedMoney(1183), signedMoney(-1183), signedMoney(0)]).toEqual(["+$11.83", "-$11.83", "$0.00"]);
  });
  it("monthly totals: yearly prices divided by 12, times facilities, rounded once", () => {
    expect(monthlyTotalCents(49000, "annual", 1)).toBe(4083);    // 40.8333
    expect(monthlyTotalCents(49000, "annual", 3)).toBe(12250);   // 1,470 a year, not 3 x 40.83 = 122.49
    expect(monthlyTotalCents(29000, "annual", 1)).toBe(2417);    // 24.1667
    expect(monthlyTotalCents(89000, "annual", 1)).toBe(7417);    // 74.1667
    expect(monthlyTotalCents(39900, "annual", 1)).toBe(3325);    // 33.25 exactly
    expect(monthlyTotalCents(2900, "monthly", 2)).toBe(5800);
    expect(monthlyTotalCents(2900, "monthly", 0)).toBe(2900);    // at least one facility, as in the database
  });
  // The five changes in the owner's screenshot of 1 Jan 2027, with the prices stored on staging.
  it.each([
    ["Essential monthly to Standard yearly", row({ new_price_cents: 49000, new_interval: "annual", monthly_revenue_change_cents: 1183 }),
      "$29.00 a month to $490.00 a year per facility", "+$11.83", "was $29.00 a month, now $40.83 a month (yearly prices ÷ 12)"],
    ["Standard yearly to Essential monthly", row({ old_price_cents: 49000, old_interval: "annual", new_price_cents: 2900, monthly_revenue_change_cents: -1183 }),
      "$490.00 a year to $29.00 a month per facility", "-$11.83", "was $40.83 a month, now $29.00 a month (yearly prices ÷ 12)"],
    ["Essential to Standard monthly, 2 facilities", row({ quantity: 2, monthly_revenue_change_cents: 4000 }),
      "$29.00 a month to $49.00 a month per facility", "+$40.00", "was $58.00 a month, now $98.00 a month for 2 facilities"],
    ["old Professional yearly to old Essential monthly", row({ old_price_cents: 39900, old_interval: "annual", new_price_cents: 990, monthly_revenue_change_cents: -2335 }),
      "$399.00 a year to $9.90 a month per facility", "-$23.35", "was $33.25 a month, now $9.90 a month (yearly prices ÷ 12)"],
    ["old Standard yearly to old Professional yearly", row({ old_price_cents: 19900, old_interval: "annual", new_price_cents: 39900, new_interval: "annual", monthly_revenue_change_cents: 1667 }),
      "$199.00 a year to $399.00 a year per facility", "+$16.67", "was $16.58 a month, now $33.25 a month (yearly prices ÷ 12)"],
  ])("%s", (_name, r, prices, change, workings) => {
    const d = describePlanChange(r);
    expect(d).toMatchObject({ prices, change, workings });
    // and the change is exactly "now" minus "was"
    expect(monthlyTotalCents(r.new_price_cents, r.new_interval, r.quantity) - monthlyTotalCents(r.old_price_cents, r.old_interval, r.quantity)).toBe(r.monthly_revenue_change_cents);
  });
  it("every upgrade and its matching downgrade are the same amount with opposite signs, for every price and facility count", () => {
    const prices: [number, string][] = [[2900, "monthly"], [29000, "annual"], [4900, "monthly"], [49000, "annual"], [8900, "monthly"], [89000, "annual"], [990, "monthly"], [19900, "annual"], [39900, "annual"]];
    for (const [a, ai] of prices) for (const [b, bi] of prices) for (let q = 1; q <= 25; q++) {
      const up = monthlyTotalCents(b, bi, q) - monthlyTotalCents(a, ai, q);
      const down = monthlyTotalCents(a, ai, q) - monthlyTotalCents(b, bi, q);
      expect(up + down).toBe(0);
      // within a cent of the exact figure (two totals, each rounded to the nearest cent)
      const exact = (b * q) / (bi === "annual" ? 12 : 1) - (a * q) / (ai === "annual" ? 12 : 1);
      expect(Math.abs(up - exact)).toBeLessThanOrEqual(1);
    }
  });
});
