"use server";
import { redirect } from "next/navigation";
import { verifyUnsubscribeToken } from "@/lib/marketing";
import { adminClient } from "@/lib/supabase/admin";
import { logServerError } from "@/lib/log";
import { requestIp, withinLimits } from "@/lib/throttle";

/** Turn promotional email off for the person the link was made for. Only ever turns it off; the database ignores an unknown person. */
export async function unsubscribeAction(formData: FormData) {
  const raw = formData.get("t");
  const userId = verifyUnsubscribeToken(raw);
  if (!userId) redirect("/unsubscribe");
  const back = (flag: string) => redirect(`/unsubscribe?t=${encodeURIComponent(String(raw))}&${flag}=1`);
  if (!(await withinLimits([{ kind: "unsubscribe-ip", value: await requestIp(), windowSeconds: 3600, max: 30 }], { failClosed: true }))) back("busy");
  const { error } = await adminClient().rpc("marketing_unsubscribe", { p_user: userId });
  if (error) { logServerError("marketing_unsubscribe_failed", error); back("error"); }
  redirect("/unsubscribe?done=1");
}
