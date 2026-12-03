import "server-only";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validators";

export function configuredOwnerId() {
  const result = uuidSchema.safeParse(process.env.ASSETTAP_PLATFORM_OWNER_ID?.trim());
  return result.success ? result.data.toLowerCase() : null;
}

export function isPlatformOwner(user: { id: string; email_confirmed_at?: string } | null) {
  const ownerId = configuredOwnerId();
  return Boolean(ownerId && user?.id === ownerId && user.email_confirmed_at);
}

export async function requirePlatformOwner() {
  if (!configuredOwnerId()) notFound();
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/admin/login");
  if (!isPlatformOwner(data.user)) notFound();
  return data.user.id;
}
