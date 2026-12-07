"use server";
import { z } from "zod";
import { actOnTask, listOpenTasks, type TaskActResult, type TaskInfo } from "@/lib/staff-api";
import { employeeRefSchema, noteSchema, pinSchema, uuidSchema } from "@/lib/validators";
import { currentKiosk } from "../actions";

const schema = z.object({
  employeeRef: employeeRefSchema, pin: pinSchema, occurrenceId: uuidSchema, action: z.enum(["claim", "release", "complete"]),
  answers: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(80)).max(20)])).optional(),
  note: noteSchema,
});

/** The tablet is identified by its own httpOnly cookie, never by anything the browser sends. */
export async function kioskTasksList(): Promise<TaskInfo[]> {
  const k = await currentKiosk();
  if (!k.ok || !k.kiosk_id) return [];
  return listOpenTasks({ kioskId: k.kiosk_id });
}

export async function kioskTaskAct(raw: unknown): Promise<TaskActResult> {
  const p = schema.safeParse(raw);
  if (!p.success) return { ok: false, code: "bad_request", message: "Please check your Employee ID and PIN and try again." };
  const k = await currentKiosk();
  if (!k.ok || !k.kiosk_id || !k.org_id) return { ok: false, code: "kiosk_invalid", message: k.message };
  return actOnTask({ place: { kioskId: k.kiosk_id }, orgId: k.org_id, ...p.data });
}
