"use client";

import { useState } from "react";
import { staffPrimary, staffQuiet } from "@/components/StaffPresentation";

/** Refusal codes that mean "not this item, for this person": the person can sensibly try a different one. */
export const TRY_ANOTHER_CODES = ["not_allocated", "phone_not_set_up", "reserved", "busy", "out_of_service"] as const;
export const shouldOfferAnother = (code?: string | null) => !!code && (TRY_ANOTHER_CODES as readonly string[]).includes(code);

/**
 * Shown under a refusal on the staff page. It cannot open the camera itself (a page cannot scan for the phone's own
 * camera app on every device), so it says plainly how to scan the right label, and lets someone who is not the
 * signed-in person sign out.
 */
export function TryAnotherPhone({ onSignOut }: { onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <button type="button" className={staffPrimary} aria-expanded={open} aria-controls="try-another-steps" onClick={() => setOpen((v) => !v)}>
        Scan a different phone
      </button>
      {open && (
        <ol id="try-another-steps" className="space-y-2 rounded-2xl bg-brand-50 p-4 text-lg">
          <li><strong>1.</strong> Open your phone&apos;s camera.</li>
          <li><strong>2.</strong> Point it at the QR label on the phone you were given.</li>
          <li><strong>3.</strong> Tap the link that appears, then sign in again.</li>
          <li className="text-base text-slate-700">Not sure which phone is yours? Ask your manager.</li>
        </ol>
      )}
      <button type="button" className={staffQuiet} onClick={onSignOut}>Not you? Sign out</button>
    </div>
  );
}
