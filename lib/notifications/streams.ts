import type { MailIdentity, MailSenders } from "@/lib/company-format";
import type { Message, NotificationKind } from "./templates";

/**
 * Which "from" address every email uses, decided in one place so the three kinds can never be mixed up.
 *  - staff:     operational alerts about equipment, shifts, tasks, inspections and faults.
 *  - admin:     account matters for managers and the owner: plan notices, security notices, invitations.
 *  - billing:   invoices, receipts and payment notices (nothing queued sends one yet; the address is ready for when they do).
 *  - promotion: marketing only.
 * The owner enters one address per kind (owner portal, Company details). Staff falls back to the admin address when empty
 * (see pickSenders); promotion never falls back, and nothing else may ever be sent from the promotion address.
 */
export type MailStream = "staff" | "admin" | "billing" | "promotion";

/** Every queued alert kind is an operational (staff) email. A Record, so adding a kind without choosing its stream is a type error. */
export const STREAM_FOR_KIND: Record<NotificationKind, MailStream> = {
  overdue_manager: "staff", overdue_owner: "staff", fault: "staff", maintenance_due: "staff", missing_auto: "staff", guest_access_ended: "staff",
  handover_reminder: "staff", handover_escalation: "staff", task_reminder: "staff", task_missed: "staff", task_escalation: "staff",
  asset_quarantined: "staff", warranty_expiry: "staff",
};
/** Sign-in security notices (the authenticator was reset) and plan-change notices to the owner are account emails. */
export const ACCOUNT_NOTICE_STREAM: MailStream = "admin";
export const OWNER_NOTICE_STREAM: MailStream = "admin";

export interface MailRouting {
  senders: MailSenders;
  /** Where a reply goes: a real inbox even when the "from" is a no-reply address. Promotions reply to sales; everything else to support. */
  replyTo: Record<MailStream, string>;
}

export function routingFor(c: { senders: MailSenders; support: string; sales: string; accounts?: string | null }): MailRouting {
  return { senders: c.senders, replyTo: { staff: c.support, admin: c.support, billing: c.accounts || c.support, promotion: c.sales } };
}

export const identityFor = (r: MailRouting, stream: MailStream): MailIdentity | null => r.senders[stream];

/** Thrown when an email is addressed to a kind the owner has not set an address for. Nothing is sent. */
export class NoSenderError extends Error {
  constructor(readonly stream: MailStream) { super(`no_sender_${stream}`); this.name = "NoSenderError"; }
}

/** Stamps a message with the sender, reply address and stream for its kind. The "from" comes only from the stream, never from the caller. */
export function addressed(message: Message, stream: MailStream, r: MailRouting): Message {
  const from = identityFor(r, stream);
  if (!from) throw new NoSenderError(stream);
  return { ...message, stream, from, replyTo: r.replyTo[stream] };
}

/**
 * Marketing email. It needs the owner's promotion address, and working https unsubscribe links (a page and a one-tap address), or it is refused (Spam Act 2003:
 * consent, a clear sender and an unsubscribe). Recording consent is the caller's job and is checked before this is called.
 */
const HTTPS_URL = /^https:\/\/[^\s/@]+(?:[/?#]\S*)?$/i;
export function addressedPromotion(message: Message, r: MailRouting, opts: { unsubscribeUrl: string; oneClickUrl: string }): Message {
  if (!HTTPS_URL.test(opts.unsubscribeUrl) || !HTTPS_URL.test(opts.oneClickUrl)) throw new Error("promotion_needs_unsubscribe");
  return { ...addressed(message, "promotion", r), unsubscribeUrl: opts.unsubscribeUrl, unsubscribeOneClickUrl: opts.oneClickUrl };
}
