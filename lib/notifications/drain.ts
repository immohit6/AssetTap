import { addressed, identityFor, STREAM_FOR_KIND, type MailRouting } from "./streams";
import { renderNotification, type Message, type Overrides, type QueuedNotification } from "./templates";

/** Anything that can deliver one e-mail. A real provider plugs in here (M7.1); tests use an in-memory mailbox. */
export interface Sender {
  /** Must be safe to call twice with the same `message.idempotencyKey` (send once, ignore the repeat): the queue repeats a message when a "sent" report is lost. */
  send(message: Message): Promise<void>;
}

/** The queue, as seen by the worker. The database-backed version calls claim_notifications / complete_notification. */
export interface Outbox {
  claim(limit: number, now: Date): Promise<QueuedNotification[]>;
  complete(id: string, ok: boolean, error: string | null, now: Date): Promise<void>;
  /** The owner's chosen wording, if any. Optional: a queue without it (or one that fails to answer) sends the built-in wording. */
  overrides?(): Promise<Overrides>;
}

/** Short, secret-free text for last_error: long token-like strings are removed. */
export function safeError(e: unknown): string {
  const raw = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return raw.replace(/[A-Za-z0-9_\-+/=]{24,}/g, "[removed]").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);
}

/**
 * Claims due notifications and sends them, one at a time, reporting each outcome. A message that fails is retried later by the
 * queue's backoff rules; one that has been claimed but whose outcome is never reported (a crash) is picked up again when its
 * lease runs out. Returns how many were sent and how many failed in this pass.
 */
export async function drainOutbox(o: { outbox: Outbox; sender: Sender; appUrl: string; routing: MailRouting; now?: () => Date; batch?: number; maxBatches?: number }) {
  const now = o.now ?? (() => new Date());
  // Every alert is a staff email. With no address for it, claim nothing: the alerts stay queued until the owner enters one.
  if (!identityFor(o.routing, "staff")) return { sent: 0, failed: 0, skipped: "no_staff_sender" as const };
  let sent = 0, failed = 0, unconfirmed = 0;
  // Reporting an outcome can fail on a database blip. Try a few times; if it still fails the row is picked up again when its lease runs out, and the
  // idempotency key stops the provider sending it twice. A failed report never stops the rest of the batch.
  const report = async (id: string, ok: boolean, error: string | null): Promise<boolean> => {
    for (let i = 0; i < 3; i++) { try { await o.outbox.complete(id, ok, error, now()); return true; } catch { /* try again */ } }
    unconfirmed++; return false;
  };
  // Wording is a nicety: if it cannot be read, e-mails still go out with the built-in text.
  let overrides: Overrides = {};
  try { overrides = (await o.outbox.overrides?.()) ?? {}; } catch { overrides = {}; }
  for (let b = 0; b < (o.maxBatches ?? 5); b++) {
    const rows = await o.outbox.claim(o.batch ?? 20, now());
    if (rows.length === 0) break;
    for (const row of rows) {
      let message: Message;
      try { message = renderNotification(row, o.appUrl, overrides); }
      catch (e) { failed++; await report(row.id, false, `render: ${safeError(e)}`); continue; }
      const stream = STREAM_FOR_KIND[row.kind];
      if (!stream) { failed++; await report(row.id, false, "render: unknown kind"); continue; }
      try { message = addressed({ ...message, idempotencyKey: `assettap-notification-${row.id}` }, stream, o.routing); }
      catch (e) { failed++; await report(row.id, false, safeError(e)); continue; }
      try { await o.sender.send(message); }
      catch (e) { failed++; await report(row.id, false, safeError(e)); continue; }
      sent++;
      await report(row.id, true, null);
    }
  }
  return { sent, failed, ...(unconfirmed ? { unconfirmed } : {}) } as { sent: number; failed: number; unconfirmed?: number; skipped?: "no_staff_sender" };
}
