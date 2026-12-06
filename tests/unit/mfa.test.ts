import { describe, expect, it } from "vitest";
import { CODE_PATTERN, mfaStep, normaliseCode } from "@/lib/mfa";

describe("mfaStep", () => {
  it("lets a session through once the code was entered", () => {
    expect(mfaStep({ currentLevel: "aal2", nextLevel: "aal2", required: true })).toBe("ok");
    expect(mfaStep({ currentLevel: "aal2", nextLevel: "aal2", required: false })).toBe("ok");
  });
  it("asks for the code when an authenticator exists but this session has not used it, required or not", () => {
    expect(mfaStep({ currentLevel: "aal1", nextLevel: "aal2", required: true })).toBe("challenge");
    expect(mfaStep({ currentLevel: "aal1", nextLevel: "aal2", required: false })).toBe("challenge");
  });
  it("makes required roles enrol, and leaves other roles alone", () => {
    expect(mfaStep({ currentLevel: "aal1", nextLevel: "aal1", required: true })).toBe("enrol");
    expect(mfaStep({ currentLevel: "aal1", nextLevel: "aal1", required: false })).toBe("ok");
  });
  it("treats anything unknown as password-only", () => {
    expect(mfaStep({ currentLevel: undefined, nextLevel: undefined, required: true })).toBe("enrol");
    expect(mfaStep({ currentLevel: null, nextLevel: "aal2", required: false })).toBe("challenge");
    expect(mfaStep({ currentLevel: "aal3", nextLevel: "aal1", required: true })).toBe("enrol");
  });
});

describe("codes", () => {
  it("accepts six digits, with or without the spacing authenticator apps show", () => {
    for (const raw of ["123456", "123 456", " 123-456 "]) expect(CODE_PATTERN.test(normaliseCode(raw))).toBe(true);
  });
  it("rejects anything else", () => {
    for (const raw of ["12345", "1234567", "12345a", "", "１２３４５６"]) expect(CODE_PATTERN.test(normaliseCode(raw))).toBe(false);
  });
});
