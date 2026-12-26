import "server-only";
import { cache } from "react";
import { z } from "zod";
import { adminClient } from "@/lib/supabase/admin";
import { logServerError } from "@/lib/log";
import { CONTACT_EMAIL } from "@/lib/site";
import { addressText, formatAbn, formatAcn, formatPhone, isPlainEmail, pickSenders, telHref, type MailSenders } from "@/lib/company-format";
import { parseLegal, type Block } from "@/lib/legal-blocks";

/**
 * Company details and legal text, edited by the platform owner in the owner portal and read here with the server's own key.
 * Everything is re-validated on the way out, so even a bad row in the database could not put markup or odd links on a public page.
 */
const str = (max: number) => z.string().max(max).optional();
const email = z.string().refine(isPlainEmail).optional();
const publicSchema = z.object({
  version: z.number().int().optional(),
  legal_name: str(120), trading_name: str(120),
  abn: z.string().regex(/^\d{11}$/).optional(), acn: z.string().regex(/^\d{9}$/).optional(),
  gst_registered: z.boolean().optional(),
  sales_email: email, support_email: email, privacy_email: email,
  phone: z.string().regex(/^(\+61[2-478]\d{8}|(1300|1800)\d{6}|13\d{4})$/).optional(), phone_hours: str(80),
  address: z.object({ line: str(100), suburb: str(60), state: z.enum(["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"]).optional(), postcode: z.string().regex(/^\d{4}$/).optional() }).optional(),
  governing_law_state: z.enum(["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"]).optional(),
});

export interface PublicCompany {
  version: number;
  legal_name?: string; trading_name?: string; abn?: string; abn_display?: string; acn?: string; acn_display?: string; gst_registered?: boolean;
  sales_email?: string; support_email?: string; privacy_email?: string;
  phone?: string; phone_display?: string; phone_tel?: string; phone_hours?: string;
  address?: { line?: string; suburb?: string; state?: string; postcode?: string; text: string };
  governing_law_state?: string;
}

/** Only what the owner marked public. Nothing private is ever returned here. */
export async function getPublicCompany(): Promise<PublicCompany | null> {
  const { data, error } = await adminClient().rpc("public_company_profile");
  if (error) { logServerError("public_company_failed", error); return null; }
  const p = publicSchema.safeParse(data ?? {});
  if (!p.success) { logServerError("public_company_invalid", p.error); return null; }
  const v = p.data;
  const out: PublicCompany = { version: v.version ?? 0 };
  if (v.legal_name) out.legal_name = v.legal_name;
  if (v.trading_name) out.trading_name = v.trading_name;
  if (v.abn) { out.abn = v.abn; out.abn_display = formatAbn(v.abn); }
  if (v.acn) { out.acn = v.acn; out.acn_display = formatAcn(v.acn); }
  if (v.gst_registered !== undefined) out.gst_registered = v.gst_registered;
  if (v.sales_email) out.sales_email = v.sales_email;
  if (v.support_email) out.support_email = v.support_email;
  if (v.privacy_email) out.privacy_email = v.privacy_email;
  if (v.phone) { out.phone = v.phone; out.phone_display = formatPhone(v.phone); const t = telHref(v.phone); if (t) out.phone_tel = t; }
  if (v.phone_hours) out.phone_hours = v.phone_hours;
  const text = addressText(v.address);
  if (v.address && text) out.address = { ...v.address, text };
  if (v.governing_law_state) out.governing_law_state = v.governing_law_state;
  return out;
}

export interface Contacts {
  support: string; sales: string; privacy: string; /** The accounts address, when the owner entered one: replies to billing emails go here. */ accounts: string | null; legalName: string | null; abn: string | null;
  /** Where each kind of Asset Tap email is sent from (staff, admin, billing, promotion). A kind is null until the owner enters an address for it. */
  senders: MailSenders;
}

/**
 * The addresses the app itself uses (for example "Questions about payment? Email ..."), whatever the owner chose to show publicly.
 * Falls back to the built-in contact address, so a missing or unreachable record never leaves a screen without a way to get help.
 */
export const getContacts = cache(async (): Promise<Contacts> => {
  const fallback: Contacts = { support: CONTACT_EMAIL, sales: CONTACT_EMAIL, privacy: CONTACT_EMAIL, accounts: null, legalName: null, abn: null, senders: { staff: null, admin: null, billing: null, promotion: null } };
  try {
    const { data, error } = await adminClient().rpc("company_contacts");
    if (error) { logServerError("company_contacts_failed", error); return fallback; }
    const p = z.object({ sales_email: email, support_email: email, privacy_email: email, accounts_email: email, legal_name: str(120), abn: z.string().regex(/^\d{11}$/).optional(), staff_email: email, staff_name: str(80), admin_email: email, admin_name: str(80), promo_email: email, promo_name: str(80), billing_email: email, billing_name: str(80) }).safeParse(data ?? {});
    if (!p.success) return fallback;
    const d = p.data;
    return { support: d.support_email ?? d.sales_email ?? CONTACT_EMAIL, sales: d.sales_email ?? CONTACT_EMAIL, privacy: d.privacy_email ?? d.sales_email ?? CONTACT_EMAIL, accounts: d.accounts_email ?? null,
      legalName: d.legal_name ?? null, abn: d.abn ?? null, senders: pickSenders(d) };
  } catch (e) { logServerError("company_contacts_failed", e); return fallback; }
});

export type LegalDoc = "terms" | "privacy";
export interface PublishedLegal { doc: LegalDoc; version: string; effective_from: string; blocks: Block[] }

/** The Terms or Privacy text in force now, or null when the owner has not published one yet (the draft pages are then shown). */
export const getPublishedLegal = cache(async (doc: LegalDoc): Promise<PublishedLegal | null> => {
  try {
    const { data, error } = await adminClient().rpc("public_legal_document", { p_doc: doc });
    if (error) { logServerError("public_legal_failed", error); return null; }
    const p = z.object({ version: z.string().max(40), effective_from: z.string(), body: z.string().max(200000) }).safeParse(data);
    if (!p.success) return null;
    return { doc, version: p.data.version, effective_from: p.data.effective_from, blocks: parseLegal(p.data.body) };
  } catch (e) { logServerError("public_legal_failed", e); return null; }
});
