"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

/** Refreshes visible operational screens and calls out an ageing snapshot. */
export function AutoRefresh({ snapshot, everyMs = 30_000 }: {
  snapshot?: { at: string; local: string };
  everyMs?: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [staleSnapshot, setStaleSnapshot] = useState<string>();
  const stamp = snapshot?.at;

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);

  useEffect(() => {
    if (!stamp) return;
    const id = setTimeout(() => setStaleSnapshot(stamp), everyMs * 2 + 15_000);
    return () => clearTimeout(id);
  }, [stamp, everyMs]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {snapshot && (
        <div className="text-sm text-slate-700">
          <p>Last updated <time dateTime={snapshot.at}>{snapshot.local}</time></p>
          <p role="status" className="font-medium text-amber-900">
            {staleSnapshot === stamp ? "These details may be out of date." : null}
          </p>
        </div>
      )}
      <button type="button" className="btn btn-secondary text-sm!" disabled={pending} onClick={() => startTransition(() => router.refresh())}>
        {pending ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}
