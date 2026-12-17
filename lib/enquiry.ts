import { z } from "zod";

/**
 * Website enquiries: what the public marketing site may send to /api/enquiry, and how it is checked.
 * Everything here is pure (no database, no network) so it can be tested exhaustively. The route calls it before anything is stored.
 * The site is untrusted: every field is validated again here and again by the database.
 */
export const ENQUIRY_MAX_BODY_BYTES = 8 * 1024;
export const ENQUIRY_TYPES = ["demo", "general", "multi_site"] as const;

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
/** Trim, drop control characters, collapse nothing else (line breaks are kept in the message only). */
const clean = (s: string) => s.replace(CONTROL, "").trim();
const oneLine = (max: number) => z.string().transform(clean).pipe(z.string().min(1).max(max).refine((v) => !/[\r\n]/.test(v), "single line"));
const wholeNumber = (max: number) => z.union([z.number(), z.string().regex(/^\d{1,7}$/).transform(Number)]).pipe(z.number().int().min(1).max(max));

export const enquirySchema = z.object({
  type: z.enum(ENQUIRY_TYPES),
  name: oneLine(100),
  email: z.string().transform((v) => clean(v).toLowerCase()).pipe(z.string().min(5).max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/)),
  organisation: oneLine(150),
  message: z.string().max(2000).transform(clean).default(""),
  plan: z.string().transform(clean).pipe(z.string().max(60)).optional(),
  equipment: wholeNumber(1_000_000).optional(),
  facilities: wholeNumber(10_000).optional(),
  source: z.string().max(120).regex(/^\/[A-Za-z0-9\-_/.]*$/).optional(),
  /** Honeypot: a real person never sees or fills this field. Anything in it means a bot. */
  website: z.string().max(200).optional(),
  /** Milliseconds since the form was opened. Bots submit instantly. */
  elapsed_ms: z.number().int().min(0).max(7 * 24 * 3600 * 1000).optional(),
}).strict();

export type Enquiry = z.infer<typeof enquirySchema>;
export type EnquiryVerdict =
  | { kind: "store"; enquiry: Enquiry }
  | { kind: "drop"; reason: "honeypot" | "too_fast" | "links" }   // answered like a success so a bot learns nothing, but never stored
  | { kind: "invalid" };

/** Looks like a sales/SEO spam message: several links. A genuine enquiry rarely has more than one. */
export const looksLikeLinkSpam = (message: string) => (message.match(/https?:\/\/|www\./gi) ?? []).length > 2;

export function judgeEnquiry(body: unknown): EnquiryVerdict {
  const parsed = enquirySchema.safeParse(body);
  if (!parsed.success) return { kind: "invalid" };
  const e = parsed.data;
  if (e.website && e.website.trim() !== "") return { kind: "drop", reason: "honeypot" };
  if (e.elapsed_ms !== undefined && e.elapsed_ms < 2500) return { kind: "drop", reason: "too_fast" };
  if (looksLikeLinkSpam(e.message)) return { kind: "drop", reason: "links" };
  return { kind: "store", enquiry: e };
}

/** The exact origins that may post enquiries (comma separated, https only, no wildcards). Empty or invalid entries are ignored. */
export function allowedOrigins(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((o) => o.trim()).filter((o) => /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(o));
}
/** A request is accepted only if the browser says it came from one of the allowed origins. A missing Origin is refused. */
export const originAllowed = (origin: string | null, allowed: string[]) => !!origin && allowed.includes(origin);
