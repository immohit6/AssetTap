import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import type { Message } from "./templates";
import { safeError, type Sender } from "./drain";
import { configuredSender } from "./sender";
import { OWNER_NOTICE_STREAM, addressed, identityFor, routingFor, type MailRouting } from "./streams";
import { getContacts } from "@/lib/company";
import { describePlanChange, money } from "@/lib/billing/plan-change-amounts";

type Asset = { id: string; name: string; short_code?: string };
export interface OwnerNotice {
  id: string; email: string; org_name: string; old_plan: string; new_plan: string; old_interval: string | null; new_interval: string | null;
  direction: "upgrade" | "downgrade" | "change"; old_price_cents: number; new_price_cents: number; quantity: number;
  monthly_revenue_change_cents: number; effective_at: string; source: "in_app" | "provider" | "operator";
  requester_email: string | null; reason: string | null;
  affected: { facilities?: { name: string; limit: number | null; paused: Asset[]; reactivated: Asset[]; paused_but_out: Asset[] }[] };
}

const clean = (v: unknown, max = 120) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const per = (interval: string | null) => (interval === "annual" ? "year" : "month");
const SOURCE = { in_app: "the customer, in Asset Tap", provider: "the customer, in the Stripe billing portal", operator: "an Asset Tap administrator" } as const;

/** Plain-text e-mail to the AssetTap owner about one customer's plan change. Prices exclude GST (as the plan table does). */
export function renderOwnerNotice(n: OwnerNotice, appUrl: string): Message {
  const org = clean(n.org_name) || "A customer";
  const facilities = n.affected.facilities ?? [];
  const amounts = describePlanChange(n);
  const listNames = (xs: Asset[]) => xs.slice(0, 20).map((a) => clean(a.name, 60)).join(", ") + (xs.length > 20 ? ` and ${xs.length - 20} more` : "");
  const lines = [
    `${org} changed plan: ${clean(n.old_plan, 40)} to ${clean(n.new_plan, 40)} (${n.direction}).`,
    "",
    `Facilities: ${facilities.map((f) => clean(f.name, 80)).join(", ") || "none"}`,
    `Changed by: ${n.requester_email ? clean(n.requester_email, 120) : "not recorded"} (${SOURCE[n.source] ?? n.source})`,
    `Effective: ${new Date(n.effective_at).toISOString().replace("T", " ").slice(0, 16)} UTC (immediately)`,
    "",
    `Old price: ${money(n.old_price_cents)} per facility per ${per(n.old_interval)}`,
    `New price: ${money(n.new_price_cents)} per facility per ${per(n.new_interval)}`,
    `Facilities billed: ${n.quantity}`,
    `Monthly income change: ${amounts.change} (${amounts.workings}; ex GST, before any Stripe proration or discount)`,
  ];
  if (n.reason) lines.push(`Reason given: ${clean(n.reason, 500)}`);
  for (const f of facilities) {
    if (!f.paused.length && !f.reactivated.length) continue;
    lines.push("", `${clean(f.name, 80)} (allowance ${f.limit ?? "unlimited"}):`);
    if (f.paused.length) lines.push(`  Paused: ${f.paused.length} (${listNames(f.paused)})`);
    if (f.paused_but_out.length) lines.push(`  Still out and to be returned: ${listNames(f.paused_but_out)}`);
    if (f.reactivated.length) lines.push(`  Reactivated: ${f.reactivated.length} (${listNames(f.reactivated)})`);
  }
  lines.push("", `All plan changes: ${appUrl}/platform/plan-changes`, "", "Asset Tap · Scan. Collect. Return.");
  return { to: n.email, subject: `Plan ${n.direction}: ${org}, ${clean(n.old_plan, 40)} to ${clean(n.new_plan, 40)}`, text: lines.join("\n") };
}

/** Sends queued plan-change e-mails. Each is claimed once (the database prevents duplicates); failures are retried later. */
export async function drainOwnerNotices(sender: Sender, appUrl: string, routing: MailRouting) {
  if (!identityFor(routing, OWNER_NOTICE_STREAM)) return { sent: 0, failed: 0, skipped: "no_admin_sender" as const };   // stays queued until the owner enters an admin address
  const db = adminClient();
  const { data, error } = await db.rpc("claim_owner_notices", { p_limit: 20 });
  if (error) throw new Error("claim_owner_notices failed");
  let sent = 0, failed = 0;
  for (const n of (data ?? []) as OwnerNotice[]) {
    try {
      await sender.send(addressed(renderOwnerNotice(n, appUrl), OWNER_NOTICE_STREAM, routing));
      await db.rpc("finish_owner_notice", { p_id: n.id, p_sent: true, p_error: null });
      sent++;
    } catch (e) {
      await db.rpc("finish_owner_notice", { p_id: n.id, p_sent: false, p_error: safeError(e) });
      failed++;
    }
  }
  return { sent, failed } as { sent: number; failed: number; skipped?: "no_admin_sender" };
}

/** Right after a plan change: send the owner e-mail now rather than waiting for the scheduled job. Never throws. */
export async function sendOwnerNoticesNow(): Promise<void> {
  const sender = configuredSender();
  if (!sender) return;   // no e-mail provider connected: the notice stays queued and is visible on the platform page
  try { await drainOwnerNotices(sender, serverEnv().APP_URL, routingFor(await getContacts())); } catch (e) { logServerError("owner_notices_failed", e); }
}
