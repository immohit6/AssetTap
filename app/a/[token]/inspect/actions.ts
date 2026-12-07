"use server";
import { z } from "zod";
import { finishInspection, startInspection, type InspectionFinishResult, type InspectionStartResult } from "@/lib/staff-api";
import { employeeRefSchema, noteSchema, pinSchema, qrTokenSchema, uuidSchema } from "@/lib/validators";
import { getAssetInfo } from "../actions";

const BAD_START: InspectionStartResult = { ok: false, code: "bad_request", message: "Please check your Employee ID and PIN and try again." };
const startSchema = z.object({ token: qrTokenSchema, employeeRef: employeeRefSchema, pin: pinSchema, planId: uuidSchema });

/** Start an inspection. The organisation comes from the server's own lookup of the label, never from the browser. */
export async function startInspectionAction(raw: unknown): Promise<InspectionStartResult> {
  const p = startSchema.safeParse(raw);
  if (!p.success) return BAD_START;
  const info = await getAssetInfo(p.data.token);
  if (!info.ok || !info.org_id) return { ok: false, code: "label_invalid", message: info.message };
  return startInspection({ orgId: info.org_id, qrToken: p.data.token, employeeRef: p.data.employeeRef, pin: p.data.pin, planId: p.data.planId });
}

const finishSchema = z.object({
  runToken: z.string().regex(/^[0-9a-f]{64}$/),
  answers: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(80)).max(20)])),
  outcome: z.enum(["pass", "fail"]),
  note: noteSchema,
});

export async function finishInspectionAction(raw: unknown): Promise<InspectionFinishResult> {
  const p = finishSchema.safeParse(raw);
  if (!p.success) return { ok: false, code: "bad_request", message: "Please check your answers and try again." };
  return finishInspection(p.data);
}
