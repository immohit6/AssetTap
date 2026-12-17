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
const create = vi.fn();
vi.mock("@/lib/staff-service", async (orig) => ({ ...(await orig<object>()), createStaffWithSetupCode: (...a: unknown[]) => create(...a) }));

import { createStaffAction } from "@/app/manage/actions";

const ROLE = "33333333-3333-4333-8333-333333333333";
const STAFF = "44444444-4444-4444-8444-444444444444";
const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.append("displayName", "Alex Demo"); f.append("employeeRef", "A100");
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  return f;
};

beforeEach(() => {
  rpc.mockReset(); create.mockReset(); canAllocate = true;
  create.mockResolvedValue({ ok: true, code: "ABCD-EFGH", staffId: STAFF });
  rpc.mockResolvedValue({ data: { ok: true }, error: null });
});

describe("add staff: designation", () => {
  it("saves the chosen designation for the new person, with the person id taken from the database", async () => {
    const r = await createStaffAction({}, form({ roleId: ROLE, staffId: "99999999-9999-4999-8999-999999999999" }));
    expect(r.ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("dock_staff_designation_set", { p_staff: STAFF, p_role: ROLE, p_reason: expect.any(String) });
    expect(r.message).toMatch(/Designation saved/);
    expect(r.secret?.value).toBe("ABCD-EFGH");
  });
  it("leaving it blank still adds the person and makes no allocation call", async () => {
    const r = await createStaffAction({}, form({ roleId: "" }));
    expect(r.ok).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
    expect(r.message).not.toMatch(/Designation/);
  });
  it("refuses a designation that is not an id, before anyone is added", async () => {
    const r = await createStaffAction({}, form({ roleId: "1; drop table staff" }));
    expect(r.error).toMatch(/Choose a designation/);
    expect(create).not.toHaveBeenCalled();
  });
  it("a manager without allocation access cannot set one, and nobody is added", async () => {
    canAllocate = false;
    const r = await createStaffAction({}, form({ roleId: ROLE }));
    expect(r.error).toMatch(/access/);
    expect(create).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a manager without allocation access can still add staff with no designation", async () => {
    canAllocate = false;
    expect((await createStaffAction({}, form())).ok).toBe(true);
  });
  it("if the designation cannot be saved the person is still added, and the manager is told where to fix it", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const r = await createStaffAction({}, form({ roleId: ROLE }));
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/could not be saved/);
    expect(r.message).not.toMatch(/boom/);
    expect(r.secret?.value).toBe("ABCD-EFGH");
  });
});
