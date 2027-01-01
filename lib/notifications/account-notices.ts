import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import type { Message } from "./templates";
import { safeError, type Sender } from "./drain";
import { ACCOUNT_NOTICE_STREAM, addressed, identityFor, type MailRouting } from "./streams";

interface AccountNotice { id: string; kind: "mfa_reset"; email: string }

/** Plain-text security e-mail to one person. No codes, links that sign in, or secrets are ever included. */
export function renderAccountNotice(n: AccountNotice, appUrl: string, supportEmail: string): Message {
  return {
    to: n.email,
    subject: "Asset Tap: your two-step sign-in was reset",
    text: [
      "Hello,",
      "",
      "An Asset Tap service administrator has reset the two-step sign-in (authenticator app) on your Asset Tap account, after confirming your identity by phone.",
      "You have been signed out on every device. Next time you log in you will be asked to set up your authenticator app again.",
      "",
      `Log in: ${appUrl}/login`,
      "",
      `If you did not ask for this, contact Asset Tap support straight away at ${supportEmail}.`,
      "",
      "Asset Tap · Scan. Collect. Return.",
    ].join("\n"),
  };
}

/** Sends queued account security e-mails. Failures are retried by the queue; nothing here is shown to customers. */
export async function drainAccountNotices(sender: Sender, appUrl: string, supportEmail: string, routing: MailRouting) {
  if (!identityFor(routing, ACCOUNT_NOTICE_STREAM)) return { sent: 0, failed: 0, skipped: "no_admin_sender" as const };   // claim nothing until the owner enters an admin address
  const db = adminClient();
  const { data, error } = await db.rpc("claim_account_notices", { p_limit: 20 });
  if (error) throw new Error("claim_account_notices failed");
  let sent = 0, failed = 0;
  for (const n of (data ?? []) as AccountNotice[]) {
    try {
      await sender.send(addressed(renderAccountNotice(n, appUrl, supportEmail), ACCOUNT_NOTICE_STREAM, routing));
      await db.rpc("finish_account_notice", { p_id: n.id, p_sent: true, p_error: null });
      sent++;
    } catch (e) {
      await db.rpc("finish_account_notice", { p_id: n.id, p_sent: false, p_error: safeError(e) });
      failed++;
    }
  }
  return { sent, failed } as { sent: number; failed: number; skipped?: "no_admin_sender" };
}
