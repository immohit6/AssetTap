import { describe, expect, it } from "vitest";
import { DOCK_CODE_MESSAGE, DOCK_MAX_BAYS, dockCreateSchema } from "@/lib/dock";

describe("dock form validation matches the database (1 to 48 compartments, DECT or Android only)", () => {
  const ok = { name: "Ward 2", model: "dect", capacity: "8" };
  it("accepts the limits and rejects outside them", () => {
    expect(dockCreateSchema.safeParse(ok).success).toBe(true);
    expect(dockCreateSchema.safeParse({ ...ok, capacity: "1" }).success).toBe(true);
    expect(dockCreateSchema.safeParse({ ...ok, capacity: String(DOCK_MAX_BAYS) }).success).toBe(true);
    for (const capacity of ["0", "49", "-1", "2.5", "", "abc"]) expect(dockCreateSchema.safeParse({ ...ok, capacity }).success).toBe(false);
  });
  it("requires a real model and a name", () => {
    expect(dockCreateSchema.safeParse({ ...ok, model: "generic" }).success).toBe(false);
    expect(dockCreateSchema.safeParse({ ...ok, model: "" }).success).toBe(false);
    expect(dockCreateSchema.safeParse({ ...ok, name: "  " }).success).toBe(false);
    expect(dockCreateSchema.safeParse({ ...ok, model: "android" }).success).toBe(true);
  });
  it("has a plain-English message for every new failure code", () => {
    for (const c of ["phone_not_set_up", "other_station", "dock_required", "telemetry_not_ready", "return_not_verified"]) expect(DOCK_CODE_MESSAGE[c]).toBeTruthy();
  });
});
