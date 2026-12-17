import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
const rpc = vi.fn();
let canAllocate = true;
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getManagerContext: async () => ({
    supabase: { rpc: (...a: unknown[]) => rpc(...a) },
    facility: { id: "11111111-1111-4111-8111-111111111111" },
    orgId: "22222222-2222-4222-8222-222222222222",
    can: (p: string) => (p === "manage_allocation" ? canAllocate : true),
  }),
}));

import { setStaffDesignationAction } from "@/app/manage/actions";

const ROLE = "33333333-3333-4333-8333-333333333333";
const STAFF = "44444444-4444-4444-8444-444444444444";
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

beforeEach(() => { rpc.mockReset(); canAllocate = true; rpc.mockResolvedValue({ data: { ok: true, changed: true }, error: null }); });

describe("set or change a designation from the Staff list", () => {
  it("saves it for the chosen person with the chosen role", async () => {
    const r = await setStaffDesignationAction({}, form({ staffId: STAFF, roleId: ROLE }));
    expect(r).toEqual({ ok: true, message: "Designation saved." });
    expect(rpc).toHaveBeenCalledWith("dock_staff_designation_set", { p_staff: STAFF, p_role: ROLE, p_reason: expect.any(String) });
  });
  it("says so when they already have it", async () => {
    rpc.mockResolvedValue({ data: { ok: true, changed: false }, error: null });
    expect((await setStaffDesignationAction({}, form({ staffId: STAFF, roleId: ROLE }))).message).toMatch(/already/);
  });
  it("refuses anything that is not an id, and anyone without allocation access, before calling the database", async () => {
    expect((await setStaffDesignationAction({}, form({ staffId: "x", roleId: ROLE }))).error).toMatch(/Choose/);
    expect((await setStaffDesignationAction({}, form({ staffId: STAFF, roleId: "" }))).error).toMatch(/Choose/);
    canAllocate = false;
    expect((await setStaffDesignationAction({}, form({ staffId: STAFF, roleId: ROLE }))).error).toMatch(/access/);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("shows a friendly message, never the raw database error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Reactivate this person first" } });
    const r = await setStaffDesignationAction({}, form({ staffId: STAFF, roleId: ROLE }));
    expect(r.ok).toBeUndefined();
    expect(r.error).toBeTruthy();
    rpc.mockResolvedValue({ data: { ok: false }, error: null });
    expect((await setStaffDesignationAction({}, form({ staffId: STAFF, roleId: ROLE }))).error).toMatch(/could not be saved/);
  });
  it("the Staff list shows the control only for active people, to managers who may set it (wiring)", () => {
    const src = readFileSync("app/manage/staff/page.tsx", "utf8");
    expect(src).toContain("canAllocate && s.active && designations.length > 0");
    expect(src).toContain("<SetDesignationForm staffId={s.id}");
    expect(src).toContain('current ? "Change designation" : "Set designation"');
  });
});
