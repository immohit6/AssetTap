import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const remove = vi.fn();
const rpc = vi.fn();
const deleteUser = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc, storage: { from: () => ({ remove }) }, auth: { admin: { deleteUser } } }) }));
const logged = vi.fn();
vi.mock("@/lib/log", () => ({ logServerError: (...a: unknown[]) => logged(...a) }));

import { customerDeleteEnabled, drainRetiredAccounts, drainStorageCleanup } from "@/lib/org-delete";

beforeEach(() => { rpc.mockReset(); remove.mockReset(); deleteUser.mockReset(); logged.mockReset(); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("customer delete switch", () => {
  it("is off unless exactly 1", () => {
    for (const v of ["", "0", "true", "yes", " 1"]) { vi.stubEnv("ALLOW_CUSTOMER_DELETE", v); expect(customerDeleteEnabled()).toBe(false); }
    vi.stubEnv("ALLOW_CUSTOMER_DELETE", "1"); expect(customerDeleteEnabled()).toBe(true);
  });
});

describe("drainStorageCleanup (audit finding 2)", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, bucket: "inspection-evidence", path: `p${i}` }));
  it("removes the claimed files, marks them done, and reports what is still waiting", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "storage_cleanup_claim" ? { data: rows(3), error: null } : fn === "storage_cleanup_pending" ? { data: 0, error: null } : { data: 1, error: null }));
    remove.mockResolvedValue({ error: null });
    expect(await drainStorageCleanup()).toEqual({ removed: 3, pending: 0 });
    expect(remove).toHaveBeenCalledWith(["p0", "p1", "p2"]);
    expect(rpc).toHaveBeenCalledWith("storage_cleanup_done", { p_ids: [1, 2, 3] });
  });
  it("a file that cannot be removed stays queued with its error, and the others still go (retried tomorrow)", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "storage_cleanup_claim" ? { data: rows(150), error: null } : fn === "storage_cleanup_pending" ? { data: 50, error: null } : { data: 1, error: null }));
    remove.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "storage unavailable" } });
    expect(await drainStorageCleanup()).toEqual({ removed: 100, pending: 50 });
    expect((remove.mock.calls[0]![0] as string[]).length).toBe(100);
    expect(rpc).toHaveBeenCalledWith("storage_cleanup_failed", expect.objectContaining({ p_error: "storage unavailable" }));
  });
  it("a thrown error is handled the same way, and an empty queue does nothing", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "storage_cleanup_claim" ? { data: rows(2), error: null } : fn === "storage_cleanup_pending" ? { data: 2, error: null } : { data: 1, error: null }));
    remove.mockRejectedValueOnce(new Error("boom"));
    expect(await drainStorageCleanup()).toEqual({ removed: 0, pending: 2 });
    rpc.mockImplementation(async (fn: string) => (fn === "storage_cleanup_claim" ? { data: [], error: null } : { data: 0, error: null }));
    remove.mockReset();
    expect(await drainStorageCleanup()).toEqual({ removed: 0, pending: 0 });
    expect(remove).not.toHaveBeenCalled();
  });
  it("if the queue cannot be read the job step fails loudly instead of pretending nothing is waiting", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "database unavailable" } });
    await expect(drainStorageCleanup()).rejects.toBeTruthy();
  });
});

describe("drainRetiredAccounts (audit finding 20)", () => {
  const due = (...ids: string[]) => ({ data: ids.map((user_id) => ({ user_id })), error: null });
  it("removes each account the database says is due, then clears it from the queue", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "account_retention_due" ? due("u1", "u2") : { data: null, error: null }));
    deleteUser.mockResolvedValue({ error: null });
    expect(await drainRetiredAccounts()).toEqual({ removed: 2, failed: 0 });
    expect(deleteUser).toHaveBeenCalledWith("u1");
    expect(rpc).toHaveBeenCalledWith("account_retention_done", { p_user: "u2" });
  });
  it("an account that is already gone counts as done; a real failure stays queued for tomorrow", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "account_retention_due" ? due("u1", "u2") : { data: null, error: null }));
    deleteUser.mockResolvedValueOnce({ error: { message: "User not found" } }).mockResolvedValueOnce({ error: { message: "auth service unavailable" } });
    expect(await drainRetiredAccounts()).toEqual({ removed: 1, failed: 1 });
    expect(rpc).toHaveBeenCalledWith("account_retention_done", { p_user: "u1" });
    expect(rpc).not.toHaveBeenCalledWith("account_retention_done", { p_user: "u2" });
  });
  it("removes nobody when the database cannot say who is due", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "database unavailable" } });
    await expect(drainRetiredAccounts()).rejects.toBeTruthy();
    expect(deleteUser).not.toHaveBeenCalled();
  });
});
