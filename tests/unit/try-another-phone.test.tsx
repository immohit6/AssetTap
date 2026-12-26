import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { shouldOfferAnother, TRY_ANOTHER_CODES, TryAnotherPhone } from "@/components/TryAnotherPhone";
import { DOCK_CODE_MESSAGE } from "@/lib/dock";

describe("refused on a phone: try a different one", () => {
  it("offers it for refusals that are about this item, and not for sign-in or system problems", () => {
    for (const c of ["not_allocated", "phone_not_set_up", "reserved", "busy", "out_of_service"]) expect(shouldOfferAnother(c), c).toBe(true);
    for (const c of ["invalid_pin", "rate_limited", "label_invalid", "session_expired", "bad_request", "", undefined, null]) expect(shouldOfferAnother(c), String(c)).toBe(false);
  });
  it("only lists codes the backend really returns to staff", () => {
    for (const c of TRY_ANOTHER_CODES) expect(DOCK_CODE_MESSAGE[c], c).toBeTruthy();
  });
  it("starts with a big Scan a different phone button, the steps hidden, and a way to sign out", () => {
    const markup = renderToStaticMarkup(<TryAnotherPhone onSignOut={() => undefined} />);
    expect(markup).toContain("Scan a different phone");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain("Open your phone");   // the steps only appear once opened
    expect(markup).toContain("Not you? Sign out");
  });
  it("the staff page shows it after a refusal and hides Collect meanwhile (wiring)", () => {
    const src = readFileSync("components/AssetFlow.tsx", "utf8");
    expect(src).toContain("setRefused(shouldOfferAnother(r.code))");
    expect(src).toContain("{refused && <TryAnotherPhone onSignOut={reset} />}");
    expect(src).toContain("{canUse && !refused && (");
    // a new attempt, or a sign-out, clears the refusal
    expect(src).toContain("setBusy(true); setError(null); setRefused(false);");
    expect(src).toContain("setError(null); setRefused(false);");
  });
});
