import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requirePlatformOwner } from "@/lib/platform-owner";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not found"); },
  redirect: (path: string) => { throw new Error(`redirect ${path}`); },
}));

const owner = "aaaaaaaa-0000-4000-8000-00000000000a";
const manager = "bbbbbbbb-0000-4000-8000-00000000000b";

beforeEach(() => { vi.stubEnv("ASSETTAP_PLATFORM_OWNER_ID", owner); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("platform owner access", () => {
  it("is disabled when the owner account has not been configured", async () => {
    vi.stubEnv("ASSETTAP_PLATFORM_OWNER_ID", "");
    await expect(requirePlatformOwner()).rejects.toThrow("not found");
    expect(getUser).not.toHaveBeenCalled();
  });

  it("sends unauthenticated visitors to the separate owner login", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    await expect(requirePlatformOwner()).rejects.toThrow("redirect /admin/login");
  });

  it("rejects a facility manager even if their email is confirmed", async () => {
    getUser.mockResolvedValue({ data: { user: { id: manager, email_confirmed_at: "confirmed" } } });
    await expect(requirePlatformOwner()).rejects.toThrow("not found");
  });

  it("requires the verified owner account", async () => {
    getUser.mockResolvedValueOnce({ data: { user: { id: owner } } });
    await expect(requirePlatformOwner()).rejects.toThrow("not found");
    getUser.mockResolvedValueOnce({ data: { user: { id: owner, email_confirmed_at: "confirmed" } } });
    await expect(requirePlatformOwner()).resolves.toBe(owner);
  });
});
