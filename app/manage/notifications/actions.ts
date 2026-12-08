"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

/** Marks the signed-in person's own alerts as read (the database only ever touches their own rows). */
export async function markAllReadAction() {
  const supabase = await createClient();
  await supabase.rpc("mark_notifications_read", { p_ids: null });
  revalidatePath("/manage", "layout");
}
