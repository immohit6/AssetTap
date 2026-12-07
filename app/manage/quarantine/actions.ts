"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { uuidSchema } from "@/lib/validators";

const BACK = "/manage/quarantine";
const KNOWN = [
  /Choose minor, major or safety/, /Say why in/, /Retired items cannot/, /already in quarantine/, /already been released/, /Write a note of/,
  /different manager must approve/, /Finish the repair job or record a passing inspection/, /is not included in your/,
];
function go(error?: string, ok?: string): never {
  redirect(error ? `${BACK}?error=${encodeURIComponent(error)}` : ok ? `${BACK}?ok=${encodeURIComponent(ok)}` : BACK);
}
function fail(error: { message?: string }): never {
  const text = error.message ?? "";
  if (/Not authorised/i.test(text)) go("You don't have access to that.");
  if (/subscription is not active/i.test(text)) go("Your AssetTap subscription is not active. Please complete your payment to access your account.");
  if (KNOWN.some((r) => r.test(text))) go(text);
  logServerError("asset_hold_failed", error);
  return go("Something went wrong. Please try again.");
}

export async function placeHoldAction(formData: FormData) {
  const p = z.object({ assetId: uuidSchema, severity: z.enum(["minor", "major", "safety"]), reason: z.string().trim().min(3).max(200) }).safeParse(Object.fromEntries(formData));
  if (!p.success) go("Choose an item and a severity, and say why in 3 to 200 characters.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("place_asset_hold", { p_asset_id: p.data.assetId, p_severity: p.data.severity, p_reason: p.data.reason, p_create_job: true });
  if (error) fail(error);
  go(undefined, "The item is in quarantine and a repair job has been raised. It cannot be collected until you approve its return.");
}

export async function releaseHoldAction(formData: FormData) {
  const p = z.object({ holdId: uuidSchema, note: z.string().trim().min(10).max(200) }).safeParse(Object.fromEntries(formData));
  if (!p.success) go("Write a note of 10 to 200 characters saying why it is safe to use again.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("release_asset_hold", { p_hold_id: p.data.holdId, p_note: p.data.note });
  if (error) fail(error);
  go(undefined, "The item is back in service.");
}
