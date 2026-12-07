import { describe, expect, it } from "vitest";
import { createTaskSchema } from "@/lib/task-form";

const F = "11111111-1111-4111-8111-111111111111";
describe("add recurring task form", () => {
  it("accepts the fields a facility without shifts actually sends", () => {
    const r = createTaskSchema.safeParse({ facilityId: F, title: "Wipe handsets", templateId: "", mode: "time", start: "06:00", due: "07:00" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.shiftName).toBe("");
  });
  it("still rejects a short name, a bad mode and a bad time", () => {
    expect(createTaskSchema.safeParse({ facilityId: F, title: "ab", mode: "time" }).success).toBe(false);
    expect(createTaskSchema.safeParse({ facilityId: F, title: "Wipe", mode: "weekly" }).success).toBe(false);
    expect(createTaskSchema.safeParse({ facilityId: F, title: "Wipe", mode: "time", start: "25:00" }).success).toBe(false);
  });
});
