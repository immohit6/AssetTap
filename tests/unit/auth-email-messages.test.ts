import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ APP_URL: "https://app.test" }) }));
vi.mock("@/lib/throttle", () => ({ requestIp: async () => "1.2.3.4", withinLimits: async () => true }));
const auth = { resend: vi.fn(), resetPasswordForEmail: vi.fn(), signUp: vi.fn() };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth }) }));
const status = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: status }) }));
import { signUpAction, forgotPasswordAction } from "@/app/auth-actions";

// Audit finding 19: the messages said "we've sent a link" even when the provider had refused to send it.
const signUp = (email = "new@example.com") => { const f = new FormData(); f.set("email", email); f.set("password", "a-long-safe-password-1"); f.set("confirmPassword", "a-long-safe-password-1"); f.set("fullName", "Pat Lee"); f.set("phone", "0400000000"); return f; };
const forgot = () => { const f = new FormData(); f.set("email", "x@example.com"); return f; };
beforeEach(() => { vi.clearAllMocks(); status.mockResolvedValue({ data: "unconfirmed", error: null }); });

describe("confirmation and reset e-mail messages tell the truth", () => {
  it("does not claim a new confirmation link was sent when the resend failed", async () => {
    auth.resend.mockResolvedValue({ error: { code: "unexpected_failure", status: 500, message: "smtp down" } });
    const r = await signUpAction({}, signUp());
    expect(r.error).toMatch(/couldn't send/i);
    expect(r.message).toBeUndefined();
  });
  it("says a link went out a moment ago when the provider says 'too soon'", async () => {
    auth.resend.mockResolvedValue({ error: { code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" } });
    const r = await signUpAction({}, signUp());
    expect(r.message).toMatch(/a moment ago/i);
    expect(r.message).not.toMatch(/we've sent a new/i);
  });
  it("still says a new link was sent when it was", async () => {
    auth.resend.mockResolvedValue({ error: null });
    expect((await signUpAction({}, signUp())).message).toMatch(/sent a new confirmation link/i);
  });
  it("reset: a provider failure is reported, but a 'too soon' reply looks the same as success (no account is revealed)", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code: "unexpected_failure", status: 500, message: "smtp down" } });
    expect((await forgotPasswordAction({}, forgot())).error).toMatch(/couldn't send/i);
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code: "over_email_send_rate_limit", status: 429, message: "rate limit" } });
    const slow = await forgotPasswordAction({}, forgot());
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    const ok = await forgotPasswordAction({}, forgot());
    expect(slow).toEqual(ok);
  });
});
