import { describe, expect, it } from "vitest";
import {
  assetSchema, historyFilterSchema, idempotencyKeySchema, loginSchema, onboardingSchema,
  credentialSchema, pinSchema, qrTokenSchema, signUpSchema, staffActionSchema,
} from "@/lib/validators";

describe("validators", () => {
  it("pin: exactly six digits", () => {
    expect(pinSchema.safeParse("012345").success).toBe(true);
    for (const bad of ["12345", "1234567", "abcdef", "12 456", ""]) expect(pinSchema.safeParse(bad).success, bad).toBe(false);
  });

  it("credential: PIN or Employee ID, trimmed and lower-cased; rejects anything odd", () => {
    expect(credentialSchema.parse("  E-1001 ")).toBe("e-1001");
    expect(credentialSchema.parse("012345")).toBe("012345");
    expect(credentialSchema.parse("AB.12/3#x")).toBe("ab.12/3#x");
    for (const bad of ["", "   ", "a b", "x".repeat(41), "=SUM(A1)", "<script>", "a;b", "é1234"]) {
      expect(credentialSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("qr token: url-safe and at least 32 chars", () => {
    expect(qrTokenSchema.safeParse("A".repeat(32)).success).toBe(true);
    expect(qrTokenSchema.safeParse("a-b_c".repeat(8)).success).toBe(true);
    for (const bad of ["short", "has space " + "a".repeat(30), "../../etc/passwd" + "a".repeat(20), "a".repeat(65), "é".repeat(32)]) {
      expect(qrTokenSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("idempotency key: 8-128 url-safe chars", () => {
    expect(idempotencyKeySchema.safeParse(crypto.randomUUID()).success).toBe(true);
    expect(idempotencyKeySchema.safeParse("short").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("a b c d e f g h").success).toBe(false);
  });

  it("staff action: action enum, pin, key, optional trimmed note up to 200 chars", () => {
    const ok = staffActionSchema.parse({ action: "report_fault", pin: "123456", idempotencyKey: "abcdefgh12", note: "  cracked  " });
    expect(ok.note).toBe("cracked");
    expect(staffActionSchema.parse({ action: "collect", pin: "123456", idempotencyKey: "abcdefgh12", note: "" }).note).toBeUndefined();
    expect(staffActionSchema.safeParse({ action: "delete", pin: "123456", idempotencyKey: "abcdefgh12" }).success).toBe(false);
    expect(staffActionSchema.safeParse({ action: "collect", pin: "123456", idempotencyKey: "abcdefgh12", note: "x".repeat(201) }).success).toBe(false);
    expect(staffActionSchema.safeParse({ action: "collect", pin: "", idempotencyKey: "abcdefgh12" }).success).toBe(false);
    expect(staffActionSchema.safeParse({ action: "collect", pin: "bad id!", idempotencyKey: "abcdefgh12" }).success).toBe(false);
  });

  it("sign up / login", () => {
    expect(signUpSchema.parse({ email: "  Boss@Example.COM ", password: "long-enough-pw" }).email).toBe("boss@example.com");
    expect(signUpSchema.safeParse({ email: "nope", password: "long-enough-pw" }).success).toBe(false);
    expect(signUpSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
  });

  it("onboarding defaults: Melbourne and 12 hours; rejects bad zones and thresholds", () => {
    const d = onboardingSchema.parse({ orgName: "Demo Care", facilityName: "Wattle House" });
    expect(d).toMatchObject({ timezone: "Australia/Melbourne", overdueHours: 12 });
    expect(onboardingSchema.parse({ orgName: "A", facilityName: "B", timezone: "Australia/Perth", overdueHours: "6" }).overdueHours).toBe(6);
    expect(onboardingSchema.safeParse({ orgName: "A", facilityName: "B", timezone: "Mars/Phobos" }).success).toBe(false);
    for (const h of ["0", "-1", "721", "1.5", "abc"]) expect(onboardingSchema.safeParse({ orgName: "A", facilityName: "B", overdueHours: h }).success, h).toBe(false);
    expect(onboardingSchema.safeParse({ orgName: "   ", facilityName: "B" }).success).toBe(false);
  });

  it("asset: name required, category free text", () => {
    expect(assetSchema.parse({ name: " Ward phone ", category: "" })).toEqual({ name: "Ward phone", category: "" });
    expect(assetSchema.parse({ name: "x" }).category).toBe("");
    expect(assetSchema.safeParse({ name: "" }).success).toBe(false);
    expect(assetSchema.safeParse({ name: "x".repeat(121) }).success).toBe(false);
  });

  it("history filters ignore malformed values instead of failing", () => {
    expect(historyFilterSchema.parse({ from: "2026-12-01", to: "garbage", asset: "nope" })).toEqual({ from: "2026-12-01" });
  });
});
