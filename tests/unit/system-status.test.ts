import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
vi.mock("server-only", () => ({}));
import { systemStatus, resetSystemStatusCache, FAIL_BACKOFF_MS } from "@/lib/system-status";

// Audit finding 16: during a database outage every request waited for the 1.5 s timeout, and the owner's maintenance switch must stay on while the database is unreachable.
const ok = (o: object) => ({ ok: true, json: async () => o }) as Response;
describe("emergency switches during a database failure", () => {
  const f = vi.fn();
  beforeEach(() => { resetSystemStatusCache(); f.mockReset(); vi.stubGlobal("fetch", f); process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co"; process.env.SUPABASE_SERVICE_ROLE_KEY = "k"; });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the last known value, so a maintenance switch stays on", async () => {
    f.mockResolvedValueOnce(ok({ maintenance: true }));
    expect((await systemStatus(1_000)).maintenance).toBe(true);
    f.mockRejectedValue(new Error("down"));
    expect((await systemStatus(1_000 + 20_000)).maintenance).toBe(true);
  });
  it("does not retry on every request during an outage", async () => {
    f.mockRejectedValue(new Error("down"));
    for (let i = 0; i < 20; i++) await systemStatus(100_000 + i * 100);
    expect(f).toHaveBeenCalledTimes(1);
    await systemStatus(100_000 + FAIL_BACKOFF_MS + 1);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("treats an error response the same way, and recovers when the database returns", async () => {
    f.mockResolvedValueOnce({ ok: false, json: async () => ({}) } as Response);
    await systemStatus(1_000); await systemStatus(1_500);
    expect(f).toHaveBeenCalledTimes(1);
    f.mockResolvedValueOnce(ok({ maintenance: true }));
    expect((await systemStatus(1_000 + FAIL_BACKOFF_MS + 1)).maintenance).toBe(true);
  });
  it("with no earlier value it fails open, because returns and history must keep working", async () => {
    f.mockRejectedValue(new Error("down"));
    expect(await systemStatus(5_000)).toEqual({ maintenance: false, registrations_paused: false, optional_features_off: false });
  });
});
