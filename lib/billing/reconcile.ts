import { mapStatus, type BillingStatus } from "@/lib/billing/events";

/** What AssetTap holds for one organisation (from `platform_billing_snapshot`). */
export interface LocalBilling {
  org_id: string; name: string; plan_key: string; status: BillingStatus; interval: string | null;
  stripe_subscription_id: string | null; current_period_end: string | null; suspended: boolean;
}
/** What Stripe holds for one subscription (reduced to the fields we compare). */
export interface RemoteSubscription {
  id: string; status: string; current_period_end: number | null; org_id: string | null; interval: string | null; plan_key: string | null;
}
export type Finding =
  | { kind: "missing_at_stripe"; org_id: string; name: string; subscription: string }
  | { kind: "unknown_at_assettap"; subscription: string; org_id: string | null }
  | { kind: "status_differs"; org_id: string; name: string; ours: string; theirs: string }
  | { kind: "plan_differs"; org_id: string; name: string; ours: string; theirs: string }
  | { kind: "interval_differs"; org_id: string; name: string; ours: string; theirs: string }
  | { kind: "period_differs"; org_id: string; name: string; ours: string; theirs: string }
  | { kind: "duplicate_subscriptions"; org_id: string; subscriptions: string[] };

const DAY = 86_400_000;

/**
 * Compare our records with Stripe's list of subscriptions. Pure: no network, no writes, so it is safe to run any time.
 * Differences are REPORTED for a person to decide; nothing is changed automatically (the webhook is what normally keeps the two in step).
 * A suspended organisation is expected to differ in status (suspension is ours, not Stripe's) and is not flagged for that.
 * Period ends within a day of each other are treated as equal (time-zone rounding).
 */
export function reconcile(local: LocalBilling[], remote: RemoteSubscription[]): Finding[] {
  const out: Finding[] = [];
  const bySub = new Map(remote.map((r) => [r.id, r]));
  const localSubs = new Set(local.map((l) => l.stripe_subscription_id).filter((s): s is string => !!s));

  const perOrg = new Map<string, string[]>();
  for (const r of remote) if (r.org_id && mapStatus(r.status) !== "cancelled") perOrg.set(r.org_id, [...(perOrg.get(r.org_id) ?? []), r.id]);
  for (const [org, subs] of perOrg) if (subs.length > 1) out.push({ kind: "duplicate_subscriptions", org_id: org, subscriptions: subs.sort() });

  for (const l of local) {
    if (!l.stripe_subscription_id) continue;
    const r = bySub.get(l.stripe_subscription_id);
    if (!r) { out.push({ kind: "missing_at_stripe", org_id: l.org_id, name: l.name, subscription: l.stripe_subscription_id }); continue; }
    const theirs = mapStatus(r.status);
    if (theirs && theirs !== l.status && !(l.suspended && l.status === "suspended")) out.push({ kind: "status_differs", org_id: l.org_id, name: l.name, ours: l.status, theirs });
    if (r.plan_key && r.plan_key !== l.plan_key) out.push({ kind: "plan_differs", org_id: l.org_id, name: l.name, ours: l.plan_key, theirs: r.plan_key });
    if (r.interval && l.interval && r.interval !== l.interval) out.push({ kind: "interval_differs", org_id: l.org_id, name: l.name, ours: l.interval, theirs: r.interval });
    if (r.current_period_end && l.current_period_end && Math.abs(r.current_period_end * 1000 - Date.parse(l.current_period_end)) > DAY)
      out.push({ kind: "period_differs", org_id: l.org_id, name: l.name, ours: l.current_period_end.slice(0, 10), theirs: new Date(r.current_period_end * 1000).toISOString().slice(0, 10) });
  }
  for (const r of remote) if (!localSubs.has(r.id) && mapStatus(r.status) !== "cancelled") out.push({ kind: "unknown_at_assettap", subscription: r.id, org_id: r.org_id });
  return out;
}

export const DESCRIBE: Record<Finding["kind"], string> = {
  missing_at_stripe: "AssetTap has a subscription that Stripe does not list",
  unknown_at_assettap: "Stripe has an active subscription that AssetTap does not know about",
  status_differs: "The subscription status differs",
  plan_differs: "The plan differs",
  interval_differs: "The billing interval differs",
  period_differs: "The paid-until date differs",
  duplicate_subscriptions: "More than one active subscription for one organisation",
};
