import "server-only";
import type { CustomerConsentOptions } from "@/components/CustomerConsent";
import { legalCurrent } from "@/lib/legal";

/** The slice of the signed-in Supabase client this needs, so it can be tested without a database. */
export interface MarketingClient { rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data?: unknown; error: { message: string } | null }> }

/**
 * What the agreement boxes should offer right now. The versions come from the database (what is in force and must be accepted), never from the
 * browser. Promotional email is only offered to a signed-in person (it is recorded against their account); at sign-up it stays off.
 */
export async function loadConsentOptions(user?: MarketingClient | null): Promise<CustomerConsentOptions> {
  const [legal, marketing] = await Promise.all([
    legalCurrent(),
    user ? Promise.resolve(user.rpc("my_marketing_status")).then((r) => !r.error).catch(() => false) : Promise.resolve(false),
  ]);
  const legalVersions = legal && (legal.terms || legal.privacy) ? { termsVersion: legal.terms, privacyVersion: legal.privacy } : undefined;
  return { legalVersions, promotionalEmails: marketing };
}

export type LegalAgreement = "not_needed" | "agreed" | "missing" | "changed" | "unreadable";

/**
 * Did this form agree to what is in force right now? "not_needed": nothing requires acceptance. "agreed": the box was ticked and the versions the
 * person saw are the versions in force. "changed": they ticked an older version (the text was updated while the page was open). "missing": box not ticked.
 * "unreadable": the versions could not be read, so nothing can be confirmed.
 */
export async function checkLegalAgreement(formData: FormData): Promise<LegalAgreement> {
  const now = await legalCurrent();
  if (!now) return "unreadable";
  if (!now.terms && !now.privacy) return "not_needed";
  if (formData.get("legal_agreement") !== "1") return "missing";
  const seenTerms = String(formData.get("terms_version") ?? "") || undefined;
  const seenPrivacy = String(formData.get("privacy_version") ?? "") || undefined;
  return seenTerms === now.terms && seenPrivacy === now.privacy ? "agreed" : "changed";
}

/** Promotional email is a separate, optional choice. Only ever turned ON here when the person ticked it; never anything else. Best effort. */
export async function applyMarketingChoice(user: MarketingClient, formData: FormData): Promise<void> {
  if (formData.get("marketing_opt_in") !== "1") return;
  try { await user.rpc("my_marketing_set", { p_subscribed: true }); } catch { /* never blocks sign-up or payment */ }
}
