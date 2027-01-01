/**
 * How a recorded plan change's amounts are shown (operator portal list and the owner's e-mail). Prices are per facility, for their own
 * billing period, ex GST. The monthly figures use exactly the same rule as the database (`_monthly_total_cents`, migration
 * 20270121000100): price x facilities, yearly prices divided by 12, rounded once to the cent. So "was", "now" and the change always add up.
 */

export type BillingInterval = string | null;

const isAnnual = (interval: BillingInterval) => interval === "annual";

/** "$490.00", "-$11.83" (no plus sign). */
export const money = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;

/** "+$11.83", "-$11.83", "$0.00": for a change, so an increase is never mistaken for a price. */
export const signedMoney = (cents: number) => `${cents > 0 ? "+" : ""}${money(cents)}`;

/** "$29.00 a month", "$490.00 a year". */
export const priceWithPeriod = (cents: number, interval: BillingInterval) => `${money(cents)} a ${isAnnual(interval) ? "year" : "month"}`;

/** A customer's monthly amount in whole cents for all their facilities: the same sum as `_monthly_total_cents` in the database. */
export function monthlyTotalCents(priceCents: number, interval: BillingInterval, quantity: number): number {
  const qty = Math.max(1, Math.trunc(quantity) || 1);
  // Integer maths until the one division, so no floating point error creeps in before rounding.
  // Prices are never negative, so Math.round (half up) matches Postgres round() (half away from zero).
  return isAnnual(interval) ? Math.round((priceCents * qty) / 12) : priceCents * qty;
}

export interface PlanChangeAmounts {
  old_price_cents: number; new_price_cents: number; old_interval: BillingInterval; new_interval: BillingInterval; quantity: number;
  monthly_revenue_change_cents: number;
}

export interface PlanChangeLines {
  /** "$29.00 a month to $490.00 a year per facility" */
  prices: string;
  /** "1 facility" */
  facilities: string;
  /** "+$11.83" */
  change: string;
  /** "was $29.00 a month, now $40.83 a month (yearly price ÷ 12)" */
  workings: string;
}

export function describePlanChange(r: PlanChangeAmounts): PlanChangeLines {
  const before = monthlyTotalCents(r.old_price_cents, r.old_interval, r.quantity);
  const after = monthlyTotalCents(r.new_price_cents, r.new_interval, r.quantity);
  const yearly = isAnnual(r.old_interval) || isAnnual(r.new_interval);
  const many = r.quantity > 1 ? ` for ${r.quantity} facilities` : "";
  return {
    prices: `${priceWithPeriod(r.old_price_cents, r.old_interval)} to ${priceWithPeriod(r.new_price_cents, r.new_interval)} per facility`,
    facilities: `${r.quantity} ${r.quantity === 1 ? "facility" : "facilities"}`,
    // The stored figure is shown as recorded (the record is append-only); it equals after - before for every change made since 20270121000100.
    change: signedMoney(r.monthly_revenue_change_cents),
    workings: `was ${money(before)} a month, now ${money(after)} a month${many}${yearly ? " (yearly prices ÷ 12)" : ""}`,
  };
}
