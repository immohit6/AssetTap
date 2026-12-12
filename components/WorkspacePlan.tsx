"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { requestUpgradeAction } from "@/app/manage/billing/upgrade-actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { UpgradeOptions } from "@/lib/billing/upgrade";

const dismissedKey = "assettap:workspace-plan-dismissed";
const changedEvent = "assettap-workspace-plan-changed";
const subscribe = (refresh: () => void) => {
  addEventListener("storage", refresh);
  addEventListener(changedEvent, refresh);
  return () => { removeEventListener("storage", refresh); removeEventListener(changedEvent, refresh); };
};
function isDismissed() {
  try { return Number(localStorage.getItem(dismissedKey)) > Date.now(); } catch { return false; }
}

export function WorkspacePlan({ options }: { options: UpgradeOptions }) {
  const pathname = usePathname();
  const dismissed = useSyncExternalStore(subscribe, isDismissed, () => false);
  const [dismissedHere, setDismissedHere] = useState(false);
  if (options.restricted) return <Link className="mb-2 flex min-h-11 items-center rounded-lg bg-amber-50 px-3 text-sm font-semibold text-amber-950 underline" href="/manage/billing">Payment needed</Link>;
  const { current, next_plan: next, usage } = options;
  if (!next || dismissed || dismissedHere) return null;
  const destination = `/manage/billing/change?plan=${encodeURIComponent(next.plan)}&interval=monthly`;
  return (
    <section aria-label="Facility plan" className={`mb-2 space-y-1 rounded-lg border border-brand-line px-3 pt-2 text-sm ${usage.near_limit ? "bg-amber-50" : "bg-brand-paper"}`}>
      <p className="font-bold text-brand-900">{current.name} plan</p>
      {usage.limit !== null && (
        <>
          <p className="text-slate-700">{usage.active} of {usage.limit} items used</p>
          {usage.limit > 0 && <meter className="block w-full" min={0} max={usage.limit} value={Math.min(usage.active, usage.limit)} aria-label="Equipment allowance used" />}
        </>
      )}
      {usage.at_limit && <p className="text-slate-700">You cannot add more items on this plan. Collecting and returning still work.</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        {options.can_upgrade ? <Link href={destination} className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline">Upgrade</Link>
          : usage.near_limit && (options.requested.includes("limit") ? <p className="text-slate-700">You asked about this limit this week.</p>
            : <form action={requestUpgradeAction}>
              <input type="hidden" name="returnTo" value={pathname} />
              <SubmitButton className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline" pendingText="Sending…">Ask your administrator</SubmitButton>
            </form>)}
        <button type="button" onClick={() => {
          setDismissedHere(true);
          try { localStorage.setItem(dismissedKey, String(Date.now() + 7 * 86_400_000)); dispatchEvent(new Event(changedEvent)); } catch { /* Storage is optional. */ }
        }} className="min-h-11 text-xs text-slate-700 underline">Dismiss plan prompt</button>
      </div>
    </section>
  );
}
