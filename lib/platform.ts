import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** What the operator pages need to decide what to show. The database still checks every action itself. */
export interface PlatformMe { listed: boolean; staff: boolean; role: "owner" | "service_admin" | null; has_factor: boolean; recent_code: boolean }
export type PlatformPermission = "owner" | "view_customers" | "mfa_recovery";

export const getPlatformMe = cache(async () => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { supabase, user: null, me: null } as const;
  const { data } = await supabase.rpc("platform_me");
  return { supabase, user: auth.user, me: (data ?? null) as PlatformMe | null } as const;
});

export function platformCan(me: PlatformMe | null, perm: PlatformPermission): boolean {
  if (!me?.staff || !me.role) return false;
  if (me.role === "owner") return true;
  return perm === "view_customers" || perm === "mfa_recovery";
}

/**
 * Gate for every operator console page. Signed out → the operator sign-in. Signed in but not platform staff → an ordinary
 * "not found" (the console does not reveal itself). Listed but not yet signed in with the authenticator code → the code step.
 */
export async function requirePlatform(perm: PlatformPermission) {
  const ctx = await getPlatformMe();
  if (!ctx.user) redirect("/platform/login");
  if (!ctx.me?.listed) notFound();
  if (!ctx.me.staff) redirect("/platform/mfa");
  if (!platformCan(ctx.me, perm)) notFound();
  return { ...ctx, me: ctx.me };
}

/**
 * Sensitive operator actions need an authenticator code entered in the last 10 minutes (the database enforces this on the new
 * functions; this check covers the older ones). Sends the person to re-enter the code, then back to `back`.
 */
export async function requireFreshCode(back: string) {
  const { me } = await getPlatformMe();
  if (me?.recent_code !== true) redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(back)}`);
}

export const platformWhen = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : "—";
