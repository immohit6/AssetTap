import type { NextRequest } from "next/server";
import { apiError, apiOk, isSameOrigin } from "@/lib/billing/api";
import { loadOwner, startPortal } from "@/lib/billing/checkout";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** POST -> { ok, url } for Stripe's hosted customer portal. Billing owner only. */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return apiError("bad_origin");
  const who = await loadOwner(await createClient());
  if (!who.ok) return apiError(who.code);
  const r = await startPortal(who.owner);
  return r.ok ? apiOk({ url: r.url }) : apiError(r.code);
}
