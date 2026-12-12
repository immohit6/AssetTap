/** Helpers for the owner's website-enquiries inbox. Pure and free of secrets, so they are unit tested. */
export const ENQUIRY_STATUSES = ["new", "read", "replied", "spam"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export type EnquiryFilter = EnquiryStatus | "all";

export const STATUS_LABEL: Record<EnquiryStatus, string> = { new: "New", read: "Read", replied: "Replied", spam: "Spam" };
export const TYPE_LABEL: Record<string, string> = { demo: "Demo request", general: "General question", multi_site: "Several facilities" };

/** Which list to show. Anything unexpected in the address falls back to New, so a hand-edited link never errors. */
export function parseFilter(raw: string | undefined): EnquiryFilter {
  if (raw === "all") return "all";
  return (ENQUIRY_STATUSES as readonly string[]).includes(raw ?? "") ? (raw as EnquiryStatus) : "new";
}

/** A reply link. The address was validated when the enquiry was stored; this still refuses anything that is not a plain address. */
export function replyHref(email: string): string | null {
  if (!/^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]+$/.test(email) || email.length > 254) return null;
  return `mailto:${email}?subject=${encodeURIComponent("Your Asset Tap enquiry")}`;
}
