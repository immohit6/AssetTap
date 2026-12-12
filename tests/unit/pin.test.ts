import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { formatSetupCode, generateSetupCode, hashSetupCode, hashSignIn, hashStaffRef, normaliseSetupCode } from "@/lib/pin";
import { normaliseEmployeeRef, SETUP_CODE_REGEX } from "@/lib/pin-format";
import { pinProblem } from "@/lib/pin-rules";

const PEPPER = "unit-test-pepper-0123456789abcdef";
const ORG = "11111111-2222-4333-8444-555555555555";

describe("hashSignIn", () => {
  it("is HMAC-SHA256 over a fixed, versioned string (the database and server must agree on it)", () => {
    const expected = createHmac("sha256", PEPPER).update(`pin:v1:${ORG}:e-1001:123457`).digest("hex");
    expect(hashSignIn(PEPPER, ORG, "e-1001", "123457")).toBe(expected);
  });
  it("is stable, case-insensitive for the ID, and sensitive to every input", () => {
    const base = hashSignIn(PEPPER, ORG, "e-1001", "123457");
    expect(hashSignIn(PEPPER, ORG, "E-1001", "123457")).toBe(base);
    expect(hashSignIn(PEPPER, ORG, "  e-1001 ", "123457")).toBe(base);
    expect(hashSignIn(PEPPER, ORG, "e-1002", "123457")).not.toBe(base);       // same PIN, different person
    expect(hashSignIn(PEPPER, ORG, "e-1001", "123458")).not.toBe(base);
    expect(hashSignIn(PEPPER, "99999999-2222-4333-8444-555555555555", "e-1001", "123457")).not.toBe(base);
    expect(hashSignIn(PEPPER + "x", ORG, "e-1001", "123457")).not.toBe(base);
  });
  it("cannot be reproduced without the pepper (a stolen database is not enough)", () => {
    const h = hashSignIn(PEPPER, ORG, "e-1001", "123457");
    let found = false;
    for (let i = 0; i < 20_000 && !found; i++) found = hashSignIn("wrong-pepper-0123456789abcdef", ORG, "e-1001", String(i).padStart(6, "0")) === h;
    expect(found).toBe(false);
  });
  it("rejects malformed input and short peppers", () => {
    for (const bad of ["12345", "1234567", "12a456", "", " 123456"]) expect(() => hashSignIn(PEPPER, ORG, "e-1", bad), bad).toThrow(/6 digits/);
    expect(() => hashSignIn(PEPPER, ORG, "bad id", "123457")).toThrow(/Employee ID/);
    expect(() => hashSignIn("short", ORG, "e-1", "123457")).toThrow(/pepper/);
  });
});

describe("setup codes", () => {
  it("hash in a different domain from PINs, bound to the person and organisation", () => {
    const code = "ABCD2345";
    const h = hashSetupCode(PEPPER, ORG, "e-1001", code);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSetupCode(PEPPER, ORG, "e-1001", "abcd-2345")).toBe(h);       // typed from a printout
    expect(hashSetupCode(PEPPER, ORG, "e-1002", code)).not.toBe(h);
    expect(h).not.toBe(createHmac("sha256", PEPPER).update(`pin:v1:${ORG}:e-1001:${code}`).digest("hex"));
  });
  it("are random, 8 characters from an alphabet without look-alikes, and displayed as two groups", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const c = generateSetupCode();
      expect(c).toMatch(SETUP_CODE_REGEX);
      expect(c).not.toMatch(/[01OIL]/);
      seen.add(c);
    }
    expect(seen.size).toBeGreaterThan(495);
    expect(formatSetupCode("ABCD2345")).toBe("ABCD-2345");
    expect(normaliseSetupCode(" abcd-2345 ")).toBe("ABCD2345");
  });
  it("reject codes of the wrong length", () => {
    expect(() => hashSetupCode(PEPPER, ORG, "e-1", "ABC")).toThrow(/setup code/);
  });
});

describe("Employee ID normalisation", () => {
  it("lower-cases and trims valid IDs and returns '' for invalid ones", () => {
    expect(normaliseEmployeeRef("  E-1001 ")).toBe("e-1001");
    for (const bad of ["", "a b", "=cmd", "-x", "x".repeat(41)]) expect(normaliseEmployeeRef(bad), bad).toBe("");
  });
});

describe("PIN quality rules", () => {
  it("accepts ordinary PINs", () => {
    for (const ok of ["482915", "030571", "718264"]) expect(pinProblem(ok, "e-1001"), ok).toBeNull();
  });
  it("refuses obvious ones", () => {
    for (const bad of ["000000", "111111", "123456", "654321", "012345", "121212", "123123", "112233", "696969"]) expect(pinProblem(bad), bad).not.toBeNull();
  });
  it("refuses a PIN that is the person's Employee ID, and wrong formats", () => {
    expect(pinProblem("104422", "104422")).toMatch(/Employee ID/);
    expect(pinProblem("104422", "A-104422")).toMatch(/Employee ID/);
    expect(pinProblem("12345")).toMatch(/6 digits/);
    expect(pinProblem("12345a")).toMatch(/6 digits/);
  });
});

describe("badge numbers", () => {
  it("accept hex or digits in any case, ignoring spaces, colons and dashes", async () => {
    const { normaliseBadge } = await import("@/lib/pin-format");
    expect(normaliseBadge("04:a1:b2:c3")).toBe("04A1B2C3");
    expect(normaliseBadge(" 04-A1 B2c3 ")).toBe("04A1B2C3");
    expect(normaliseBadge("0012345678")).toBe("0012345678");
  });
  it("refuse anything that cannot be a card serial number", async () => {
    const { normaliseBadge } = await import("@/lib/pin-format");
    for (const bad of ["", "12345", "ZZZZZZZZ", "04A1B2C3D4E5F6A7B8C9D0E1", "hello world", "04A1;B2C3", "<script>"]) expect(normaliseBadge(bad), bad).toBe("");
  });
  it("hash with their own domain, bound to the organisation, and never equal a PIN or setup hash", async () => {
    const { hashBadge, hashSignIn } = await import("@/lib/pin");
    const a = hashBadge(PEPPER, "org-1", "04A1B2C3");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashBadge(PEPPER, "org-1", "04:a1:b2:c3")).toBe(a);
    expect(hashBadge(PEPPER, "org-2", "04A1B2C3")).not.toBe(a);
    expect(hashBadge("another-pepper-0123456789ab", "org-1", "04A1B2C3")).not.toBe(a);
    expect(hashSignIn(PEPPER, "org-1", "04a1b2c3", "123456")).not.toBe(a);
    expect(() => hashBadge(PEPPER, "org-1", "nope")).toThrow(/Invalid badge/);
    expect(() => hashBadge("short", "org-1", "04A1B2C3")).toThrow(/pepper/);
  });
});

describe("hashStaffRef", () => {
  const pepper = "x".repeat(32);
  it("is stable, case-insensitive for the Employee ID, and different from the PIN and badge hashes", () => {
    const r = hashStaffRef(pepper, "org-1", "EMP-1");
    expect(r).toMatch(/^[0-9a-f]{32}$/);
    expect(hashStaffRef(pepper, "org-1", "emp-1")).toBe(r);
    expect(hashStaffRef(pepper, "org-2", "EMP-1")).not.toBe(r);
    expect(hashStaffRef(pepper, "org-1", "EMP-2")).not.toBe(r);
    expect(hashStaffRef("y".repeat(32), "org-1", "EMP-1")).not.toBe(r);
    expect(hashSignIn(pepper, "org-1", "EMP-1", "123456").startsWith(r)).toBe(false);
  });
  it("rejects a short pepper and bad input", () => {
    expect(() => hashStaffRef("short", "org-1", "EMP-1")).toThrow();
    expect(() => hashStaffRef(pepper, "", "EMP-1")).toThrow();
  });
});

