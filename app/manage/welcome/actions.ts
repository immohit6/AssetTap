"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getManagerContext } from "@/lib/auth";

const STEP = z.enum(["welcome", "facility", "labels", "allocation", "kiosk", "completed"]);
const GO: Record<string, string> = { start: "/manage/welcome#checklist", explore: "/manage", guide: "/help/getting-started" };

/** Records progress. The database checks the person may change this organisation (view for "welcome", manage rights otherwise). */
export async function markOnboardingAction(formData: FormData) {
  const step = STEP.safeParse(formData.get("step"));
  if (!step.success) redirect("/manage/welcome");
  const { supabase, orgId, facility } = await getManagerContext();
  await supabase.rpc("mark_onboarding", { p_org: orgId, p_facility: facility.id, p_step: step.data });
  revalidatePath("/manage", "layout");
  const go = String(formData.get("go") ?? "");
  redirect(GO[go] ?? "/manage/welcome#checklist");
}
