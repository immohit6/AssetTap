import "server-only";
import type { Sender } from "./drain";
import { resendSender } from "./resend";

/** Same rule as RESEND_API_KEY in lib/env.ts. Read on its own here, so a status page never fails because some other setting is missing. */
const RESEND_KEY = /^re_[A-Za-z0-9_]{8,200}$/;

/**
 * The e-mail provider in use, or null when none is connected. Resend (chosen 20 Dec 2026) is used once RESEND_API_KEY is set in the
 * hosting settings; until then the job routes queue alerts but send nothing, and say so. This is the only place a provider is wired in.
 */
export function configuredSender(): Sender | null {
  const key = process.env.RESEND_API_KEY?.trim();
  return key && RESEND_KEY.test(key) ? resendSender(key) : null;
}
