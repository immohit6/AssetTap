import type { Sender } from "./drain";
import type { Message } from "./templates";

/** Resend's send endpoint. The key is sent only here, in the Authorization header, never logged. */
export const RESEND_ENDPOINT = "https://api.resend.com/emails";

export class SendError extends Error {
  constructor(readonly status: number, readonly code: string) { super(`resend ${status} ${code}`); this.name = "SendError"; }
}

/** A display name that cannot break the From header: no quotes, angle brackets or control characters. */
const safeName = (name: string) => name.replace(/[\u0000-\u001f\u007f"<>\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;

/** The JSON Resend expects. Exported for tests. Refuses a message the streams layer did not address (no `from`), and a promotion without both unsubscribe links. */
export function resendPayload(m: Message): Record<string, unknown> {
  if (!m.from || !EMAIL.test(m.from.email)) throw new SendError(0, "no_from");
  if (!EMAIL.test(m.to)) throw new SendError(0, "bad_to");
  const name = safeName(m.from.name);
  const body: Record<string, unknown> = {
    from: name ? `"${name}" <${m.from.email}>` : m.from.email,
    to: [m.to],
    subject: m.subject,
    text: m.text,
  };
  if (m.replyTo) {
    if (!EMAIL.test(m.replyTo)) throw new SendError(0, "bad_reply_to");
    body.reply_to = m.replyTo;
  }
  if (m.stream === "promotion") {
    // Promotional mail must carry a working unsubscribe link and the RFC 8058 one-tap header, or it is not sent at all.
    if (!m.unsubscribeUrl?.startsWith("https://") || !m.unsubscribeOneClickUrl?.startsWith("https://")) throw new SendError(0, "no_unsubscribe");
    body.headers = { "List-Unsubscribe": `<${m.unsubscribeOneClickUrl}>, <${m.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  }
  return body;
}

/**
 * Sends through Resend. The queue's idempotency key goes in Resend's Idempotency-Key header, so a message repeated after a lost
 * "sent" report (or a retried request) is delivered once. Any non-2xx answer throws: the queue keeps the message and retries it later.
 */
export function resendSender(apiKey: string, fetchImpl: typeof fetch = fetch, timeoutMs = 15_000): Sender {
  return {
    async send(m: Message) {
      const body = resendPayload(m);
      const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "User-Agent": "assettap" };
      if (m.idempotencyKey) headers["Idempotency-Key"] = m.idempotencyKey.slice(0, 256);
      let res: Response;
      try {
        res = await fetchImpl(RESEND_ENDPOINT, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new SendError(0, "network");
      }
      if (res.ok) return;
      let code = "error";
      try { const j = (await res.json()) as { name?: unknown }; if (typeof j.name === "string") code = j.name.replace(/[^a-z_]/gi, "").slice(0, 60) || "error"; } catch { /* no body */ }
      throw new SendError(res.status, code);
    },
  };
}
