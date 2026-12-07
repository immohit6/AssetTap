import { describe, expect, it } from "vitest";
import { destinationAfterVerify, parseEmailLink } from "@/lib/email-link";

const p = (q: string) => parseEmailLink(new URLSearchParams(q));

describe("email link parsing", () => {
  it("accepts a token link only with a known type", () => {
    expect(p("token_hash=abc&type=recovery")).toMatchObject({ kind: "otp", otpType: "recovery" });
    expect(p("token_hash=abc&type=admin").kind).toBe("invalid");
    expect(p("token_hash=&type=signup").kind).toBe("invalid");
  });

  it("falls back to the code flow and rejects empty links", () => {
    expect(p("code=xyz")).toMatchObject({ kind: "code", code: "xyz" });
    expect(p("").kind).toBe("invalid");
  });

  it("only redirects to fixed pages", () => {
    expect(p("code=x&next=https://evil.example")).toMatchObject({ next: "/manage" });
    expect(p("code=x&next=//evil.example")).toMatchObject({ next: "/manage" });
    expect(p("code=x&next=/onboarding")).toMatchObject({ next: "/onboarding" });
  });

  it("a user-supplied type cannot steer a code link to the password-reset page", () => {
    const link = p("code=x&type=recovery&next=/manage");
    expect(link.kind).toBe("code");
    if (link.kind !== "invalid") expect(destinationAfterVerify(link)).toBe("/manage");
  });

  it("a verified recovery token lands on the password-reset page", () => {
    const link = p("token_hash=abc&type=recovery&next=/manage");
    if (link.kind === "invalid") throw new Error("expected a valid link");
    expect(destinationAfterVerify(link)).toBe("/reset-password");
  });
});
