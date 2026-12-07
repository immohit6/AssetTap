import { renderNotification, type Message, type Overrides, type QueuedNotification } from "./templates";

/** Anything that can deliver one e-mail. A real provider plugs in here (M7.1); tests use an in-memory mailbox. */
export interface Sender { send(message: Message): Promise<void> }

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
export async function drainOutbox(o: { outbox: Outbox; sender: Sender; appUrl: string; now?: () => Date; batch?: number; maxBatches?: number }) {
  const now = o.now ?? (() => new Date());
  let sent = 0, failed = 0;
  // Wording is a nicety: if it cannot be read, e-mails still go out with the built-in text.
  let overrides: Overrides = {};
  try { overrides = (await o.outbox.overrides?.()) ?? {}; } catch { overrides = {}; }
  for (let b = 0; b < (o.maxBatches ?? 5); b++) {
    const rows = await o.outbox.claim(o.batch ?? 20, now());
    if (rows.length === 0) break;
    for (const row of rows) {
      let message: Message;
      try { message = renderNotification(row, o.appUrl, overrides); }
      catch (e) { failed++; await o.outbox.complete(row.id, false, `render: ${safeError(e)}`, now()); continue; }
      try { await o.sender.send(message); }
      catch (e) { failed++; await o.outbox.complete(row.id, false, safeError(e), now()); continue; }
      sent++;
      await o.outbox.complete(row.id, true, null, now());
    }
  }
  return { sent, failed };
}
