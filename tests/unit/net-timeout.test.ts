import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestTimeout, STAFF_REQUEST_TIMEOUT_MS, withTimeout } from "@/lib/net-timeout";

afterEach(() => { vi.useRealTimers(); });

describe("withTimeout (staff screens in a Wi-Fi dead spot)", () => {
  it("passes a prompt answer straight through", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 1000)).resolves.toBe("ok");
  });
  it("gives up on a request that never answers, inside the ten-second collect budget plus a little", async () => {
    vi.useFakeTimers();
    const hung = withTimeout(new Promise<never>(() => undefined));
    vi.advanceTimersByTime(STAFF_REQUEST_TIMEOUT_MS);
    await expect(hung).rejects.toBeInstanceOf(RequestTimeout);
    expect(STAFF_REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
  });
  it("passes a network failure through as a failure", async () => {
    await expect(withTimeout(Promise.reject(new TypeError("Failed to fetch")), 1000)).rejects.toThrow("Failed to fetch");
  });
});
