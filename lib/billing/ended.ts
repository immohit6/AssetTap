/**
 * Where a signed-in manager goes when their organisation's subscription has ended.
 *
 * A cancelled organisation still counts as "operational" for the database (records are kept and managers can sign in), so the
 * old routing let a cancelled customer into the full dashboard and never showed them the payment page. They are now sent to
 * /account/payment, where an owner can start a new plan (or open the billing portal) and anyone else is told who to ask.
 * A suspended organisation is a support matter, not a payment one, so it is not redirected here.
 */
export function needsPaymentPage(state: { operational: boolean; billing_status: string }): boolean {
  return !state.operational || state.billing_status === "cancelled";
}

