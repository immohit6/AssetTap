import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiOk, isSameOrigin } from "@/lib/billing/api";
import { loadOwner, startCheckout } from "@/lib/billing/checkout";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const body = z.object({ plan: z.string().max(40), interval: z.string().max(20), acceptLegal: z.boolean().optional() }).strict();

/** POST { plan, interval, acceptLegal? } -> { ok, url }. Billing owner only. Prices and organisation come from the server, never the request. */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return apiError("bad_origin");
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("bad_request");
  const who = await loadOwner(await createClient());
  if (!who.ok) return apiError(who.code);
  const r = await startCheckout(who.owner, parsed.data.plan, parsed.data.interval, undefined, parsed.data.acceptLegal === true);
  return r.ok ? apiOk({ url: r.url }) : apiError(r.code);
}
