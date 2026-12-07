"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

const PATH = "/platform/fault-categories";
const KNOWN = [/Give a reason/, /Give the category a name/, /cannot contain links/, /position must be/, /letters or numbers/, /At most 12/, /Unknown category/, /on or off/, /Too many categories/, /Not authorised/];
function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}
function back(error?: string, ok?: string): never {
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(PATH)}`);
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : ok ? `${PATH}?ok=${encodeURIComponent(ok)}` : PATH);
}
const reason = z.string().trim().min(5).max(300);
const label = z.string().trim().min(2).max(40);
const sort = z.coerce.number().int().min(1).max(999);

export async function saveFaultCategoryAction(formData: FormData) {
  const p = z.object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/).optional().or(z.literal("")), label, sort, reason,
  }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a name (2 to 40 characters), a position (1 to 999) and a reason (5 to 300 characters).");
  const active = formData.get("active") === "on";
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_fault_category_save", { p_key: p.data.key || null, p_label: p.data.label, p_active: p.data.key ? active : true, p_sort: p.data.sort, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("fault_category_failed", error); back(message(error.message)); }
  back(undefined, p.data.key ? "The category is saved." : "The category is added. Staff will see it on their next fault report.");
}
