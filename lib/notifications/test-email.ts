import type { MailStream } from "./streams";
import type { Message } from "./templates";

export const TEST_STREAM_LABEL: Record<MailStream, string> = {
  staff: "staff alert", admin: "admin", billing: "billing", promotion: "promotional",
};

const WHAT: Record<MailStream, string> = {
  staff: "Staff alert emails: overdue equipment, faults, handovers, tasks and inspections.",
  admin: "Admin emails: security notices, plan changes and invitations.",
  billing: "Billing emails: invoices, receipts and payment notices.",
  promotion: "Promotional emails: news, tips and offers. These are only ever sent to people who opted in, and always carry an unsubscribe link.",
};

/**
 * The body of a test email. It holds nothing about any customer, and says plainly that it is a test, so it can never be mistaken for a
 * real alert. The "from", reply address and stream are added afterwards by addressed(), never here.
 */
export function buildTestEmail(stream: MailStream, to: string, idempotencyKey: string): Message {
  const label = TEST_STREAM_LABEL[stream];
  return {
    to, idempotencyKey,
    subject: `[Test] Asset Tap ${label} email`,
    text: [
      `This is a test of Asset Tap ${label} emails. Nothing has happened and nothing needs doing.`,
      "",
      WHAT[stream],
      "",
      "You asked for it from Company details in the owner portal, and it was sent to your own sign-in address only.",
      "If it arrived in a spam or junk folder, mark it as not spam, so real alerts reach people. If it did not arrive at all, check the email provider settings.",
    ].join("\n"),
  };
}
