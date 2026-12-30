export interface BillingSummary {
  plan_key: string;
  plan_name: string;
  status: "none" | "incomplete" | "trialing" | "active" | "past_due" | "cancelled" | "suspended";
  interval: "monthly" | "annual" | null;
  current_period_end: string | null;
  past_due_since: string | null;
  /** Set while a cancellation is scheduled: the subscription keeps working until then. */
  cancel_at?: string | null;
  blocked_reason: string | null;
  limits: { facilities: number | null; assets: number | null; staff: number | null; kiosks: number | null };
  usage: { facilities: number; assets: number; staff: number; kiosks: number };
}

export const STATUS_WORDS: Record<BillingSummary["status"], { label: string; tone: "success" | "info" | "warning" | "danger" | "neutral"; help: string }> = {
  none: { label: "Free pilot", tone: "info", help: "You are on the free pilot. There are no limits and nothing to pay." },
  incomplete: { label: "Payment needed", tone: "warning", help: "Your AssetTap subscription is not active. Please complete your payment to access your account." },
  trialing: { label: "Payment needed", tone: "warning", help: "Free trials are no longer offered. Please complete your payment to keep using AssetTap." },
  active: { label: "Active", tone: "success", help: "Your subscription is active." },
  past_due: { label: "Payment needed", tone: "warning", help: "The last payment did not go through. You can keep adding things for a short time; after that only collecting and returning equipment continues." },
  cancelled: { label: "Ended", tone: "danger", help: "The subscription has ended. Your data is kept. Equipment can no longer be collected, returns keep working for 7 days and then stop, and adding new things is paused. Choose a plan to start again." },
  suspended: { label: "Suspended", tone: "danger", help: "This organisation has been suspended. Equipment can no longer be collected, and returns stop 7 days after the suspension began. Please contact AssetTap support." },
};

/** Percentage used for a limit, or null when unlimited. Never over 100. */
export function usagePercent(used: number, limit: number | null): number | null {
  if (limit === null || limit <= 0) return null;
  return Math.min(100, Math.round((used / limit) * 100));
}
