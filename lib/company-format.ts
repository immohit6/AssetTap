/** Pure helpers for the company details (no secrets, no server access), so they are unit tested and shared by the app and the public API. */

export const PUBLIC_FIELDS = [
  { key: "legal_name", label: "Legal name" },
  { key: "trading_name", label: "Trading name" },
  { key: "abn", label: "ABN" },
  { key: "acn", label: "ACN" },
  { key: "gst_registered", label: "GST registered" },
  { key: "sales_email", label: "Sales email" },
  { key: "support_email", label: "Support email" },
  { key: "privacy_email", label: "Privacy email" },
  { key: "phone", label: "Phone number" },
  { key: "phone_hours", label: "Phone hours" },
  { key: "address", label: "Address" },
  { key: "governing_law_state", label: "Governing law (state)" },
] as const;
export type PublicFieldKey = (typeof PUBLIC_FIELDS)[number]["key"];

const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/;
export const isPlainEmail = (v: unknown): v is string => typeof v === "string" && v.length <= 254 && EMAIL.test(v);

/** 51824753556 -> 51 824 753 556 */
export function formatAbn(abn: string): string {
  const d = abn.replace(/\s/g, "");
  return /^\d{11}$/.test(d) ? `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : abn;
}
/** 004085616 -> 004 085 616 */
export function formatAcn(acn: string): string {
  const d = acn.replace(/\s/g, "");
  return /^\d{9}$/.test(d) ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : acn;
}
/** The way people read an Australian number: +61390000000 -> 03 9000 0000, +61400000000 -> 0400 000 000, 1300000000 -> 1300 000 000, 131111 -> 13 11 11 */
export function formatPhone(phone: string): string {
  if (/^\+614\d{8}$/.test(phone)) { const n = `0${phone.slice(3)}`; return `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`; }
  if (/^\+61[2378]\d{8}$/.test(phone)) { const n = `0${phone.slice(3)}`; return `${n.slice(0, 2)} ${n.slice(2, 6)} ${n.slice(6)}`; }
  if (/^(1300|1800)\d{6}$/.test(phone)) return `${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7)}`;
  if (/^13\d{4}$/.test(phone)) return `${phone.slice(0, 2)} ${phone.slice(2, 4)} ${phone.slice(4)}`;
  return phone;
}
/** A tap-to-call link, only for a number in one of the stored shapes. */
export function telHref(phone: string): string | null {
  return /^(\+61[2-478]\d{8}|(1300|1800)\d{6}|13\d{4})$/.test(phone) ? `tel:${phone}` : null;
}
export function mailHref(email: string): string | null { return isPlainEmail(email) ? `mailto:${email}` : null; }

export interface CompanyAddress { line?: string; suburb?: string; state?: string; postcode?: string }
export function addressText(a: CompanyAddress | null | undefined): string | null {
  if (!a) return null;
  const last = [a.suburb, a.state, a.postcode].filter(Boolean).join(" ");
  const out = [a.line, last].filter(Boolean).join(", ");
  return out || null;
}

/**
 * Midnight at the start of a calendar day in Sydney, as a UTC instant. Used for "effective from" dates, so a date chosen in the
 * owner portal means that day in Australia whatever the server clock says, including across daylight saving.
 */
/** A version name the owner typed, made safe: spaces and slashes become dashes (the database allows letters, numbers, dots, dashes, underscores). */
export function cleanVersionName(raw: string): string {
  return raw.normalize("NFKC").trim().replace(/[\s/\\]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

export function sydneyMidnightIso(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const probe = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== date) return null;
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Sydney", timeZoneName: "longOffset" }).formatToParts(probe).find((p) => p.type === "timeZoneName")?.value ?? "";
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(part);
  if (!m) return null;
  const when = new Date(`${date}T00:00:00${m[1]}${m[2]}:${m[3]}`);
  return Number.isNaN(when.getTime()) ? null : when.toISOString();
}

export interface MailIdentity { email: string; name: string }
export interface MailSenders { staff: MailIdentity | null; admin: MailIdentity | null; billing: MailIdentity | null; promotion: MailIdentity | null }
interface RawSenders { staff_email?: string; staff_name?: string; admin_email?: string; admin_name?: string; promo_email?: string; promo_name?: string; billing_email?: string; billing_name?: string }

/**
 * Which address each kind of email is sent from.
 *  - admin: managers, account owners and billing (plan changes, payment notices, invitations, security notices).
 *  - billing: invoices, receipts and payment notices. Uses the admin address until the owner enters a billing one.
 *  - staff: staff alerts (overdue equipment, handover, tasks, inspections, faults). Uses the admin address until the owner enters a staff one.
 *  - promotion: marketing only. Never falls back to another address: promotional email is sent only from an address the owner chose for it.
 * A kind with no address is null, and nothing of that kind may be sent.
 */
export function pickSenders(raw: RawSenders): MailSenders {
  const id = (email: string | undefined, name: string | undefined): MailIdentity | null => (email ? { email, name: name || "Asset Tap" } : null);
  const admin = id(raw.admin_email, raw.admin_name);
  return { admin, staff: id(raw.staff_email, raw.staff_name) ?? admin, billing: id(raw.billing_email, raw.billing_name) ?? admin, promotion: id(raw.promo_email, raw.promo_name) };
}
