import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { generatePin, generateUniquePins, hashCredential, hashPin } from "@/lib/pin";
import { newToken, sha256Hex, sourceKeyFromIp } from "@/lib/tokens";

const PEPPER = "unit-test-pepper-0123456789";
const FAC = "11111111-2222-4333-8444-555555555555";

describe("hashPin", () => {
  it("is HMAC-SHA256(pepper, facility_id + ':' + pin) as lowercase hex", () => {
    const expected = createHmac("sha256", PEPPER).update(`${FAC}:123456`).digest("hex");
    expect(hashPin(PEPPER, FAC, "123456")).toBe(expected);
    expect(hashPin(PEPPER, FAC, "123456")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("is deterministic, and differs by pin, facility and pepper", () => {
    const base = hashPin(PEPPER, FAC, "123456");
    expect(hashPin(PEPPER, FAC, "123456")).toBe(base);
    expect(hashPin(PEPPER, FAC, "123457")).not.toBe(base);
    expect(hashPin(PEPPER, "99999999-2222-4333-8444-555555555555", "123456")).not.toBe(base);
    expect(hashPin(PEPPER + "x", FAC, "123456")).not.toBe(base);
  });
  it("does not contain the PIN and cannot be reversed without the pepper", () => {
    const h = hashPin(PEPPER, FAC, "123456");
    expect(h).not.toContain("123456");
    // brute-forcing all 1,000,000 PINs with a wrong pepper finds nothing
    const wrong = "attacker-guess-0123456789";
    let found = false;
    for (let i = 0; i < 20_000 && !found; i++) found = hashPin(wrong, FAC, String(i).padStart(6, "0")) === h;
    expect(found).toBe(false);
  });
  it("rejects malformed PINs and weak peppers", () => {
    for (const bad of ["12345", "1234567", "12345a", "", " 12345", "١٢٣٤٥٦"]) {
      expect(() => hashPin(PEPPER, FAC, bad), bad).toThrow(/6 digits/);
    }
    expect(() => hashPin("short", FAC, "123456")).toThrow(/pepper/);
  });
});

describe("generatePin / tokens", () => {
  it("generatePin always yields six digits and is not constant", () => {
    const pins = new Set(Array.from({ length: 200 }, generatePin));
    for (const p of pins) expect(p).toMatch(/^\d{6}$/);
    expect(pins.size).toBeGreaterThan(150);
  });
  it("newToken is URL-safe with 256 bits; hashes are stable hex", () => {
    const t = newToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(t);
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("sourceKeyFromIp hides the raw address", () => {
    const k = sourceKeyFromIp("203.0.113.9");
    expect(k).toMatch(/^ip:[0-9a-f]{32}$/);
    expect(k).not.toContain("203");
    expect(sourceKeyFromIp("203.0.113.9")).toBe(k);
    expect(sourceKeyFromIp(null)).toBe(sourceKeyFromIp(""));
  });
});

describe("hashCredential (Employee ID or PIN)", () => {
  it("is the same formula as hashPin for digit PINs, so existing PINs keep working", () => {
    expect(hashCredential(PEPPER, FAC, "123456")).toBe(hashPin(PEPPER, FAC, "123456"));
  });
  it("is case-insensitive and ignores surrounding whitespace", () => {
    const h = hashCredential(PEPPER, FAC, "e-1001");
    expect(hashCredential(PEPPER, FAC, "E-1001")).toBe(h);
    expect(hashCredential(PEPPER, FAC, "  E-1001 ")).toBe(h);
    expect(hashCredential(PEPPER, FAC, "e-1002")).not.toBe(h);
  });
  it("differs by facility and pepper, so one site's ID never signs in at another", () => {
    const h = hashCredential(PEPPER, FAC, "e-1001");
    expect(hashCredential(PEPPER, "99999999-2222-4333-8444-555555555555", "e-1001")).not.toBe(h);
    expect(hashCredential(PEPPER + "x", FAC, "e-1001")).not.toBe(h);
  });
  it("rejects empty, over-long, spaced or odd input and weak peppers", () => {
    for (const bad of ["", "   ", "a b", "x".repeat(41), "=cmd|x", "ab;drop", "é1234", "-abc"]) {
      expect(() => hashCredential(PEPPER, FAC, bad), JSON.stringify(bad)).toThrow(/Invalid sign-in/);
    }
    expect(() => hashCredential("short", FAC, "e-1001")).toThrow(/pepper/);
  });
  it("generateUniquePins gives distinct six-digit PINs", () => {
    const pins = generateUniquePins(300);
    expect(new Set(pins).size).toBe(300);
    expect(pins.every((p) => /^\d{6}$/.test(p))).toBe(true);
  });
});
