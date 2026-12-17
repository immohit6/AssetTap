"use client";

import { useId } from "react";

export interface CustomerConsentOptions {
  legalVersions?: { termsVersion?: string; privacyVersion?: string };
  promotionalEmails?: boolean;
}

/** The server supplies approved versions and enables each control when its recording is available. */
export function CustomerConsent({ legalVersions, promotionalEmails = false }: CustomerConsentOptions) {
  const legalId = useId();
  const emailId = useId();
  const agreementActive = Boolean(legalVersions?.termsVersion || legalVersions?.privacyVersion);
  const hasTerms = !legalVersions || Boolean(legalVersions.termsVersion);
  const hasPrivacy = !legalVersions || Boolean(legalVersions.privacyVersion);
  const checkbox = "mt-1 size-5 shrink-0 accent-brand-700";

  return (
    <fieldset className="min-w-0 rounded-xl border border-brand-line bg-white px-3 pb-3 text-brand-900 sm:px-4">
      <legend className="px-1 text-sm font-semibold">Agreements and email preferences</legend>
      <div className="space-y-2">
        {legalVersions && (
          <>
            {legalVersions.termsVersion && <input type="hidden" name="terms_version" value={legalVersions.termsVersion} />}
            {legalVersions.privacyVersion && <input type="hidden" name="privacy_version" value={legalVersions.privacyVersion} />}
          </>
        )}
        <div>
          <label htmlFor={legalId} className="flex min-h-11 items-start gap-3 py-2 text-sm font-semibold">
            <input id={legalId} type="checkbox" name="legal_agreement" value="1" required={agreementActive}
              disabled={!agreementActive} aria-describedby={`${legalId}-details`} className={checkbox} />
            <span>I agree to the {hasTerms ? "Terms of Service" : ""}{hasTerms && hasPrivacy ? " and " : ""}{hasPrivacy ? "Privacy Policy" : ""}.</span>
          </label>
          <div id={`${legalId}-details`} className="pl-8 text-sm text-slate-700">
            <p>
              {hasTerms && <a href="/terms" target="_blank" rel="noopener" className="mr-3 font-semibold underline">Terms of Service</a>}
              {hasPrivacy && <a href="/privacy" target="_blank" rel="noopener" className="font-semibold underline">Privacy Policy</a>}
              <span className="block text-xs">Both open in a new tab.</span>
            </p>
            {!agreementActive && <p className="mt-1">Preview only. The documents are still drafts.</p>}
          </div>
        </div>
        <div className="border-t border-brand-line pt-1">
          <label htmlFor={emailId} className="flex min-h-11 items-start gap-3 py-2 text-sm font-semibold">
            <input id={emailId} type="checkbox" name="marketing_opt_in" value="1"
              disabled={!promotionalEmails} aria-describedby={`${emailId}-details`} className={checkbox} />
            <span>I’d like to receive promotional emails from Asset Tap.</span>
          </label>
          <p id={`${emailId}-details`} className="pl-8 text-sm text-slate-700">
            {promotionalEmails ? "Optional. You can unsubscribe at any time." : "Optional. Promotional emails are unavailable for now."}
          </p>
        </div>
      </div>
    </fieldset>
  );
}
