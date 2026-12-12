import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
import { friendlyDbError } from "@/lib/auth";

describe("friendlyDbError passes billing messages through (they are already plain English)", () => {
  it.each([
    "Your Starter plan allows up to 50 items. Upgrade the plan to add more.",
    "The subscription has ended, so nothing new can be added and equipment can't be collected. Returns keep working for 7 days, then stop. Choose a plan to start again.",
    "The last payment has not gone through, so nothing new can be added. Collecting and returning equipment still works.",
    "This organisation is suspended, so equipment can't be collected. Returns stop working 7 days after the suspension began. Please contact AssetTap support.",
  ])("%s", (m) => expect(friendlyDbError(m)).toBe(m));
  it("still hides unknown database errors", () => expect(friendlyDbError("duplicate key value violates unique constraint")).toMatch(/Something went wrong/));
});
