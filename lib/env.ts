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
  /** Set to "1" only when live Stripe has been approved by the owner. Until then live events are refused. */
  STRIPE_ALLOW_LIVE: z.string().optional().transform((v) => v === "1"),
  APP_URL: z.string().url().transform((u) => u.replace(/\/+$/, "")),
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
