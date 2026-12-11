import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const remove = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ storage: { from: () => ({ remove }) } }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

import { customerDeleteEnabled, removeEvidenceFiles } from "@/lib/org-delete";

afterEach(() => { vi.unstubAllEnvs(); remove.mockReset(); });

describe("customer delete switch", () => {
  it("is off unless exactly 1", () => {
    for (const v of ["", "0", "true", "yes", " 1"]) { vi.stubEnv("ALLOW_CUSTOMER_DELETE", v); expect(customerDeleteEnabled()).toBe(false); }
    vi.stubEnv("ALLOW_CUSTOMER_DELETE", "1"); expect(customerDeleteEnabled()).toBe(true);
  });
});

describe("removeEvidenceFiles", () => {
  it("removes in chunks of 100 and reports how many failed", async () => {
    remove.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "x" } });
    expect(await removeEvidenceFiles(Array.from({ length: 150 }, (_, i) => `p${i}`))).toBe(50);
    expect(remove).toHaveBeenCalledTimes(2);
    expect((remove.mock.calls[0]![0] as string[]).length).toBe(100);
  });
  it("counts a thrown error as failed and does nothing for an empty list", async () => {
    remove.mockRejectedValueOnce(new Error("boom"));
    expect(await removeEvidenceFiles(["a", "b"])).toBe(2);
    remove.mockReset();
    expect(await removeEvidenceFiles([])).toBe(0);
    expect(remove).not.toHaveBeenCalled();
  });
});
