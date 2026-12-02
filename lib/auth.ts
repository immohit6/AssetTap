import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export interface Facility {
  id: string;
  org_id: string;
  name: string;
  timezone: string;
  overdue_hours: number;
}

/**
 * The logged-in manager, their organisation and facility. Everything is derived server-side from the
 * session and RLS: no organisation or facility id is ever accepted from the browser.
 */
export async function getManagerContext() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");

  const { data: membership } = await supabase.from("memberships").select("org_id, role").limit(1).maybeSingle();
  if (!membership) redirect("/onboarding");

  const { data: facility } = await supabase
    .from("facilities")
    .select("id, org_id, name, timezone, overdue_hours")
    .order("created_at")
    .limit(1)
    .maybeSingle<Facility>();
  if (!facility) redirect("/onboarding");

  return { supabase, user: auth.user, orgId: membership.org_id as string, facility };
}

/** Friendly message for database errors raised by our manager functions. */
export function friendlyDbError(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  if (/Not authorised/i.test(message)) return "You don't have access to that.";
  const known = [
    /not marked faulty/i, /already retired/i, /not checked out/i, /Retired items cannot/i, /already belong/i, /time zone/i,
  ];
  return known.some((r) => r.test(message)) ? message : "Something went wrong. Please try again.";
}
