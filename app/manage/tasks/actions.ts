"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { uuidSchema } from "@/lib/validators";

const BACK = "/manage/tasks";
const KNOWN = [
  /Give the task a name/, /Choose one of this facility/, /A shift task takes/, /Give a start time/, /A timed task does not/, /Choose how often/,
  /Choose at least one day/, /not part of this facility/, /Choose a task template/, /no published version/, /up to 50 active/, /Say why in/, /heads-up time/, /no longer open/,
];
function go(error?: string, ok?: string): never {
  redirect(error ? `${BACK}?error=${encodeURIComponent(error)}` : ok ? `${BACK}?ok=${encodeURIComponent(ok)}` : BACK);
}
function fail(error: { message?: string }): never {
  const text = error.message ?? "";
  if (/Not authorised/i.test(text)) go("You don't have access to that.");
  if (/subscription is not active/i.test(text)) go("Your AssetTap subscription is not active. Please complete your payment to access your account.");
  if (KNOWN.some((r) => r.test(text))) go(text);
  logServerError("task_schedule_failed", error);
  return go("Something went wrong. Please try again.");
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const days = (fd: FormData) => [...new Set(fd.getAll("day").map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort();
const optionalUuid = z.union([uuidSchema, z.literal("")]).transform((v) => (v === "" ? null : v));

const createSchema = z.object({
  facilityId: uuidSchema, title: z.string().trim().min(3).max(80), templateId: optionalUuid,
  mode: z.enum(["shift", "time"]), shiftName: z.string().trim().max(40), start: z.union([time, z.literal("")]), due: z.union([time, z.literal("")]),
});

export async function createTaskScheduleAction(formData: FormData) {
  const p = createSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) go("Give the task a name of 3 to 80 characters and choose when it repeats.");
  const d = days(formData);
  if (d.length === 0) go("Choose at least one day of the week.");
  const supabase = await createClient();
  const shift = p.data.mode === "shift";
  const { error } = await supabase.rpc("create_task_schedule", {
    p_facility_id: p.data.facilityId, p_title: p.data.title, p_template: p.data.templateId, p_mode: p.data.mode,
    p_shift_name: shift ? p.data.shiftName : null, p_start: shift ? null : p.data.start || null, p_due: shift ? null : p.data.due || null, p_days: d,
  });
  if (error) fail(error);
  go(undefined, "The task schedule is added. The tasks appear within 15 minutes.");
}

export async function setTaskScheduleActiveAction(formData: FormData) {
  const p = z.object({ id: uuidSchema, active: z.enum(["true", "false"]) }).safeParse(Object.fromEntries(formData));
  if (!p.success) go("Something went wrong. Please try again.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_task_schedule_active", { p_id: p.data.id, p_active: p.data.active === "true" });
  if (error) fail(error);
  go(undefined, p.data.active === "true" ? "The task schedule is running again." : "The task schedule is paused. Tasks already created stay as they are.");
}

export async function skipTaskOccurrenceAction(formData: FormData) {
  const p = z.object({ id: uuidSchema, reason: z.string().trim().min(3).max(200) }).safeParse(Object.fromEntries(formData));
  if (!p.success) go("Say why in 3 to 200 characters.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("skip_task_occurrence", { p_occurrence_id: p.data.id, p_reason: p.data.reason });
  if (error) fail(error);
  go(undefined, "That task is skipped and the reason is recorded.");
}

export async function setTaskAlertsAction(formData: FormData) {
  const p = z.object({ id: uuidSchema, remind: z.union([z.literal(""), z.coerce.number().int().min(5).max(480)]), missed: z.string().optional() }).safeParse(Object.fromEntries(formData));
  if (!p.success) go("The heads-up time must be between 5 minutes and 8 hours.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_task_schedule_alerts", { p_id: p.data.id, p_remind_minutes: p.data.remind === "" ? null : p.data.remind, p_alert_missed: p.data.missed === "on" });
  if (error) fail(error);
  go(undefined, "Alert settings saved.");
}
