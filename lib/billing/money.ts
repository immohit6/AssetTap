/** Whole-cent money handling for the operator's price forms. Integer cents only, never floating point arithmetic on money. */

/** "29", "29.9", "29.90" to 2900, 2990, 2990. Anything else (signs, commas, three decimals, text, empty) is null. */
export function dollarsToCents(input: unknown): number | null {
  if (typeof input !== "string") return null;
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return cents <= 10_000_000 ? cents : null;
}

export const centsToDollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
