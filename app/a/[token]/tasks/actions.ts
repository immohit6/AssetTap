"use server";
import { z } from "zod";
import { actOnTask, listOpenTasks, type TaskActResult, type TaskInfo } from "@/lib/staff-api";
import { employeeRefSchema, noteSchema, pinSchema, qrTokenSchema, uuidSchema } from "@/lib/validators";
import { getAssetInfo } from "../actions";

const schema = z.object({
  employeeRef: employeeRefSchema, pin: pinSchema, occurrenceId: uuidSchema, action: z.enum(["claim", "release", "complete"]),
  answers: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(80)).max(20)])).optional(),
  note: noteSchema,
});

export async function labelTasksList(token: string): Promise<TaskInfo[]> {
  const t = qrTokenSchema.safeParse(token);
  return t.success ? listOpenTasks({ qrToken: t.data }) : [];
}

/** The organisation comes from the server's own lookup of the label, never from the browser. */
export async function labelTaskAct(token: string, raw: unknown): Promise<TaskActResult> {
  const t = qrTokenSchema.safeParse(token);
  const p = schema.safeParse(raw);
  if (!p.success || !t.success) return { ok: false, code: "bad_request", message: "Please check your Employee ID and PIN and try again." };
  const info = await getAssetInfo(t.data);
  if (!info.ok || !info.org_id) return { ok: false, code: "label_invalid", message: info.message };
  return actOnTask({ place: { qrToken: t.data }, orgId: info.org_id, ...p.data });
}
