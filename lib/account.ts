import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/** Where the signed-in person stands. Read from the database for this session only; never from the browser or user metadata. */
export interface AccountState {
  has_org: boolean; org_id: string | null; role: string | null; can_bill: boolean; operational: boolean; billing_status: string; details_pending?: boolean;
  platform_staff_listed: boolean; has_factor: boolean; reenrol_required: boolean; mfa_choice_made: boolean; snoozed_until: string | null;
}

export const getAccount = cache(async () => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { supabase, user: null, state: null, aal: null } as const;
  const [{ data: state }, { data: aal }] = await Promise.all([
    supabase.rpc("my_account_state"),
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);
  return { supabase, user: auth.user, state: (state ?? null) as AccountState | null, aal } as const;
});

/** First name for greetings, from what the person typed at sign-up (display only). */
export function firstName(meta: Record<string, unknown> | undefined): string | null {
  const full = typeof meta?.full_name === "string" ? meta.full_name.trim() : "";
  const first = full.split(/\s+/)[0] ?? "";
  return first && first.length <= 40 ? first : null;
}
