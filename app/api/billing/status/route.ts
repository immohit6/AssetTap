import { apiError, apiOk } from "@/lib/billing/api";
import { loadOwner } from "@/lib/billing/checkout";
import { currentBillingMode } from "@/lib/billing/pricing";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** GET -> { ok, mode, status }. The verified activation state of the signed-in billing owner's organisation. Never granted from a redirect. */
export async function GET() {
  const who = await loadOwner(await createClient());
  if (!who.ok) return apiError(who.code);
  return apiOk({ mode: await currentBillingMode(), status: who.owner.status });
}
