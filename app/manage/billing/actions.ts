"use server";
import { redirect } from "next/navigation";
import { loadOwner, startCheckout, startPortal } from "@/lib/billing/checkout";
import { createClient } from "@/lib/supabase/server";

/** Both forms post here. The plan and interval are checked against an allow-list; prices and the organisation come from the server. */
export async function checkoutAction(formData: FormData): Promise<void> {
  const who = await loadOwner(await createClient());
  if (!who.ok) redirect(`/manage/billing?problem=${who.code}`);
  const r = await startCheckout(who.owner, formData.get("plan"), formData.get("interval"));
  if (!r.ok) redirect(`/manage/billing?problem=${r.code}`);
  redirect(r.url);
}

export async function portalAction(): Promise<void> {
  const who = await loadOwner(await createClient());
  if (!who.ok) redirect(`/manage/billing?problem=${who.code}`);
  const r = await startPortal(who.owner);
  if (!r.ok) redirect(`/manage/billing?problem=${r.code}`);
  redirect(r.url);
}
