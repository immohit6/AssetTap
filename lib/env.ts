import "server-only";
import { z } from "zod";

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  PIN_PEPPER: z.string().min(16, "PIN_PEPPER must be at least 16 characters"),
  /** Shared secret for scheduled jobs (at least 32 random characters). Without it the job routes refuse everyone. */
  CRON_SECRET: z.string().min(32).optional(),
  /** Stripe webhook signing secret (test mode while billing is being built). Without it the webhook route does not exist. */
  STRIPE_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** Stripe secret key. TEST keys only (sk_test_...): a live key is refused until the owner approves live payments. */
  STRIPE_SECRET_KEY: z.string().min(16).optional(),
  /** Stripe price ids, one per plan and interval (test mode), named after the plans customers see. Never taken from the browser. */
  STRIPE_PRICE_ESSENTIAL_MONTHLY: z.string().min(3).optional(),
  STRIPE_PRICE_ESSENTIAL_ANNUAL: z.string().min(3).optional(),
  STRIPE_PRICE_STANDARD_MONTHLY: z.string().min(3).optional(),
  STRIPE_PRICE_STANDARD_ANNUAL: z.string().min(3).optional(),
  STRIPE_PRICE_PLUS_MONTHLY: z.string().min(3).optional(),
  STRIPE_PRICE_PLUS_ANNUAL: z.string().min(3).optional(),
  /** The earlier names (internal plan keys). Still accepted; the names above win when both are set. */
  STRIPE_PRICE_STARTER_MONTHLY: z.string().min(3).optional(),
  STRIPE_PRICE_STARTER_ANNUAL: z.string().min(3).optional(),
  STRIPE_PRICE_PROFESSIONAL_MONTHLY: z.string().min(3).optional(),
  STRIPE_PRICE_PROFESSIONAL_ANNUAL: z.string().min(3).optional(),
  STRIPE_PRICE_BUSINESS_MONTHLY: z.string().min(3).optional(),
  STRIPE_PRICE_BUSINESS_ANNUAL: z.string().min(3).optional(),
  /** Optional one-time setup fee price (test mode). Charged once, on the first checkout only. Unset: no setup fee. */
  STRIPE_PRICE_SETUP_FEE: z.string().min(3).optional(),
  /** Test only: points the Stripe client at a local stand-in server. Ignored unless the key is a test key. */
  STRIPE_API_BASE: z.string().url().optional(),
  /** Set to "1" only when live Stripe has been approved by the owner. Until then live events are refused. */
  STRIPE_ALLOW_LIVE: z.string().optional().transform((v) => v === "1"),
  /** SERVER ONLY. Resend API key (re_...), used to send every AssetTap e-mail. Unset: e-mail is queued but nothing is sent. */
  RESEND_API_KEY: z.string().regex(/^re_[A-Za-z0-9_]{8,200}$/, "RESEND_API_KEY must be a Resend API key (re_...)").optional(),
  APP_URL: z.string().url().transform((u) => u.replace(/\/+$/, "")),
  /** Set to "1" to let staff add and use passkeys on their own phones. Off by default: nothing ships to production without the owner's approval. */
  STAFF_PASSKEYS_ENABLED: z.string().optional().transform((v) => v === "1"),
  /** Passkey relying-party id: the site's host name (no scheme or port). Defaults to the host of APP_URL. A passkey only works on this host and its subdomains. */
  WEBAUTHN_RP_ID: z.string().min(1).max(253).optional(),
  /** Comma-separated exact origins (https://host) a passkey may be used from. Defaults to the origin of APP_URL. */
  WEBAUTHN_ORIGINS: z.string().min(1).max(1000).optional(),
});

export type ServerEnv = z.infer<typeof schema>;
let cached: ServerEnv | undefined;

/** Validated server environment. Read lazily so `next build` works without secrets. */
export function serverEnv(): ServerEnv {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid or missing environment variables: ${names}. See .env.example.`);
    }
    cached = parsed.data;
  }
  return cached;
}
