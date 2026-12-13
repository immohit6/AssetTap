import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CustomerConsent } from "@/components/CustomerConsent";

function inputNamed(markup: string, name: string) {
  return markup.match(new RegExp(`<input\\b[^>]*\\bname="${name}"[^>]*>`))?.[0];
}

describe("customer consent choices", () => {
  it("keeps draft controls unavailable and excludes document versions", () => {
    const markup = renderToStaticMarkup(<CustomerConsent />);
    expect(inputNamed(markup, "legal_agreement")).toContain('disabled=""');
    expect(inputNamed(markup, "marketing_opt_in")).toContain('disabled=""');
    expect(inputNamed(markup, "terms_version")).toBeUndefined();
    expect(inputNamed(markup, "privacy_version")).toBeUndefined();
  });

  it("requires only the legal checkbox and keeps both choices initially unticked", () => {
    const markup = renderToStaticMarkup(
      <CustomerConsent legalVersions={{ termsVersion: "terms-test", privacyVersion: "privacy-test" }} promotionalEmails />,
    );
    const agreement = inputNamed(markup, "legal_agreement");
    const marketing = inputNamed(markup, "marketing_opt_in");
    expect(agreement).toContain('required=""');
    expect(marketing).toContain('value="1"');
    expect(marketing).not.toContain("required=");
    expect(markup).not.toContain('checked=""');
    expect(markup).not.toContain('disabled=""');
    expect(inputNamed(markup, "terms_version")).toContain('value="terms-test"');
    expect(inputNamed(markup, "privacy_version")).toContain('value="privacy-test"');
  });

  it("names only the documents that are published, and keeps the box active with just the Terms", () => {
    const markup = renderToStaticMarkup(<CustomerConsent legalVersions={{ termsVersion: "terms-test" }} />);
    expect(inputNamed(markup, "legal_agreement")).toContain('required=""');
    expect(inputNamed(markup, "terms_version")).toContain('value="terms-test"');
    expect(inputNamed(markup, "privacy_version")).toBeUndefined();
    expect(markup).toContain("I agree to the Terms of Service.");
    expect(markup).not.toContain("Privacy Policy");
  });
});
