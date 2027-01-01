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
  if (options.restricted) return <Link className="flex min-h-11 items-center rounded-xl bg-amber-50 px-3 text-sm font-semibold text-amber-950 underline" href="/manage/billing">Payment needed</Link>;
  const { current, next_plan: next, usage } = options;
  if (!next || dismissed || dismissedHere) return null;
  const destination = `/manage/billing/change?plan=${encodeURIComponent(next.plan)}&interval=monthly`;
  return (
    <section aria-label="Facility plan" className={`space-y-1.5 rounded-xl border px-3.5 pt-3 text-sm ${usage.near_limit ? "border-amber-300 bg-amber-50 text-amber-950" : "border-white/15 bg-white/8 text-[#dbe6ec]"}`}>
      <p className={`font-bold ${usage.near_limit ? "text-amber-950" : "text-white"}`}>{current.name} plan</p>
      {usage.limit !== null && (
        <>
          <p>{usage.active} of {usage.limit} items used</p>
          {usage.limit > 0 && <meter className="workspace-meter block w-full" min={0} max={usage.limit} value={Math.min(usage.active, usage.limit)} aria-label="Equipment allowance used" />}
        </>
      )}
      {usage.at_limit && <p>You cannot add more items on this plan. Collecting and returning still work.</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        {options.can_upgrade ? <Link href={destination} className={`inline-flex min-h-11 items-center font-bold underline ${usage.near_limit ? "text-amber-950" : "text-[#7ee8d6]"}`}>Upgrade</Link>
          : usage.near_limit && (options.requested.includes("limit") ? <p>You asked about this limit this week.</p>
            : <form action={requestUpgradeAction}>
              <input type="hidden" name="returnTo" value={pathname} />
              <SubmitButton className={`inline-flex min-h-11 items-center font-bold underline ${usage.near_limit ? "text-amber-950" : "text-[#7ee8d6]"}`} pendingText="Sending…">Ask your administrator</SubmitButton>
            </form>)}
        <button type="button" onClick={() => {
          setDismissedHere(true);
          try { localStorage.setItem(dismissedKey, String(Date.now() + 7 * 86_400_000)); dispatchEvent(new Event(changedEvent)); } catch { /* Storage is optional. */ }
        }} className="min-h-11 text-xs underline">Dismiss plan prompt</button>
      </div>
    </section>
  );
}
