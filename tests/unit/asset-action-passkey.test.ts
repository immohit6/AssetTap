import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
const performAssetAction = vi.fn();
let passkeysOn = true;
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/env", () => ({
  serverEnv: () => ({ PIN_PEPPER: "test-pepper-0123456789abcdef", APP_URL: "https://assettap.test", STAFF_PASSKEYS_ENABLED: passkeysOn, SUPABASE_SERVICE_ROLE_KEY: "x", NEXT_PUBLIC_SUPABASE_URL: "https://x.test" }),
}));
vi.mock("@/lib/staff-api", () => ({
  performAssetAction: (...a: unknown[]) => performAssetAction(...a),
  completePinSetup: vi.fn(),
  requestSourceKey: async () => "src:unit",
}));
const { assetAction } = await import("@/app/a/[token]/actions");

const TOKEN = "A".repeat(43);
const SESSION = "s".repeat(43);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const bad = { ok: false, code: "bad_request" };

beforeEach(() => {
  rpc.mockReset();
  performAssetAction.mockReset();
  passkeysOn = true;
  rpc.mockImplementation(async (fn: string) =>
    fn === "public_asset_info"
      ? { data: { ok: true, org_id: "org-1", facility_id: "fac-1", asset_name: "Phone", facility_name: "Oaks" }, error: null }
      : { data: { ok: true, action: "collect" }, error: null });
  performAssetAction.mockResolvedValue({ ok: true, action: "lookup" });
});

describe("assetAction with a passkey session", () => {
  it("still signs in with Employee ID and PIN exactly as before", async () => {
    const r = await assetAction({ token: TOKEN, employeeRef: "emp1", pin: "123456", action: "lookup" });
    expect(r).toMatchObject({ ok: true });
    expect(performAssetAction).toHaveBeenCalledWith(expect.objectContaining({ employeeRef: "emp1", pin: "123456", orgId: "org-1", facilityId: "fac-1", qrToken: TOKEN }));
    expect(rpc).not.toHaveBeenCalledWith("passkey_perform_asset_action", expect.anything());
  });

  it("runs the action for a passkey session through the database, sending only a hash of the session", async () => {
    const r = await assetAction({ token: TOKEN, passkeySession: SESSION, action: "collect", idempotencyKey: "collect-key-1", shiftChoice: "AM" });
    expect(r).toMatchObject({ ok: true, action: "collect" });
    expect(performAssetAction).not.toHaveBeenCalled();
    const [fn, args] = rpc.mock.calls.find((c) => c[0] === "passkey_perform_asset_action")!;
    expect(fn).toBe("passkey_perform_asset_action");
    expect(args).toMatchObject({ p_session_hash: sha256(SESSION), p_qr_token: TOKEN, p_action: "collect", p_idempotency_key: "collect-key-1", p_source_key: "src:unit", p_shift_choice: "AM" });
    expect(JSON.stringify(args)).not.toContain(SESSION);
  });

  it("only passes a shift choice for a collection", async () => {
    await assetAction({ token: TOKEN, passkeySession: SESSION, action: "lookup", shiftChoice: "AM" });
    const args = rpc.mock.calls.find((c) => c[0] === "passkey_perform_asset_action")![1];
    expect(args.p_shift_choice).toBeNull();
  });

  it("never mixes a passkey session with an Employee ID, a badge or a PIN", async () => {
    for (const extra of [{ pin: "123456" }, { employeeRef: "emp1" }, { badge: "BADGE12345" }, { employeeRef: "emp1", pin: "123456" }])
      expect(await assetAction({ token: TOKEN, passkeySession: SESSION, action: "lookup", ...extra })).toMatchObject(bad);
    expect(rpc).not.toHaveBeenCalled();
    expect(performAssetAction).not.toHaveBeenCalled();
  });

  it("still needs a PIN with an Employee ID, and a way to sign in at all", async () => {
    expect(await assetAction({ token: TOKEN, employeeRef: "emp1", action: "lookup" })).toMatchObject(bad);
    expect(await assetAction({ token: TOKEN, pin: "123456", action: "lookup" })).toMatchObject(bad);
    expect(await assetAction({ token: TOKEN, action: "lookup" })).toMatchObject(bad);
    expect(performAssetAction).not.toHaveBeenCalled();
  });

  it("refuses a malformed session token", async () => {
    for (const passkeySession of ["", "short", "!".repeat(43), "s".repeat(44)])
      expect(await assetAction({ token: TOKEN, passkeySession, action: "lookup" })).toMatchObject(bad);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("needs an idempotency key for anything but a lookup, as with a PIN", async () => {
    expect(await assetAction({ token: TOKEN, passkeySession: SESSION, action: "collect" })).toMatchObject(bad);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is refused when passkeys are switched off, without touching the database", async () => {
    passkeysOn = false;
    expect(await assetAction({ token: TOKEN, passkeySession: SESSION, action: "lookup" })).toMatchObject({ ok: false, code: "passkeys_unavailable" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
