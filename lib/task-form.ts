import { z } from "zod";
import { uuidSchema } from "@/lib/validators";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const optionalUuid = z.union([uuidSchema, z.literal("")]).transform((v) => (v === "" ? null : v));

/**
 * The "add a recurring task" form. The shift field is only on the page when the facility has shifts set up, so it is
 * optional here: a facility with no shifts must still be able to add timed tasks (the database checks the rest).
 */
export const createTaskSchema = z.object({
  facilityId: uuidSchema, title: z.string().trim().min(3).max(80), templateId: optionalUuid.optional().default(null),
  mode: z.enum(["shift", "time"]), shiftName: z.string().trim().max(40).optional().default(""),
  start: z.union([time, z.literal("")]).optional().default(""), due: z.union([time, z.literal("")]).optional().default(""),
});
