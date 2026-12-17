"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { dismissJobNoticeAction, getJobNoticesAction, type JobNotice } from "@/app/manage/job-actions";

const POLL_MS = 20_000;
const MAX_SHOWN = 2; // keeps the pop-ups from covering the page on a phone; the rest are in the Jobs list
const KIND: Record<string, string> = { repair: "Fault reported", inspection: "Inspection due", other: "New job" };

/**
 * Pop-up notifications for new jobs (a reported fault creates one automatically). Checks every 20 seconds while the tab
 * is visible. Each pop-up opens the job directly or can be dismissed; dismissing only hides it for this person.
 * The job stays highlighted in the Jobs list until someone takes, completes or cancels it.
 */
export function JobNotifier() {
  const [notices, setNotices] = useState<JobNotice[]>([]);
  const [unactioned, setUnactioned] = useState(0);
  const hidden = useRef(new Set<string>());

  const load = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const r = await getJobNoticesAction().catch(() => null);
    if (!r) return;
    setUnactioned(r.unactioned);
    setNotices(r.notices.filter((n) => !hidden.current.has(n.id)));
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => void load(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(first); clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);

  const hide = (id: string) => {
    hidden.current.add(id);
    setNotices((n) => n.filter((x) => x.id !== id));
    void dismissJobNoticeAction(id).catch(() => undefined);
  };

  return (
    <>
      {unactioned > 0 && (
        <div className="no-print border-b border-amber-300 bg-amber-50">
          <p className="mx-auto max-w-6xl px-4 py-2 text-sm font-medium text-amber-900">
            {unactioned} job{unactioned === 1 ? "" : "s"} waiting to be actioned. <Link className="underline" href="/manage/jobs">Open jobs</Link>
          </p>
        </div>
      )}
      <section aria-label="Notifications" aria-live="polite" className="no-print pointer-events-none fixed inset-x-2 bottom-2 z-50 flex flex-col gap-2 pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-96">
        {notices.slice(0, MAX_SHOWN).map((n) => (
          <div key={n.id} role="status" className={`pointer-events-auto flex items-center gap-2 rounded-xl border-2 bg-white p-2 shadow-lg sm:block sm:p-4 ${n.priority === "urgent" ? "border-red-600" : "border-amber-500"}`}>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 sm:text-sm">{KIND[n.kind] ?? "New job"}{n.priority === "urgent" ? " · Urgent" : ""}</p>
              <p className="truncate font-semibold sm:whitespace-normal">{n.title}</p>
              <p className="truncate text-sm text-slate-700">{n.asset_name} <span className="font-mono">({n.short_code})</span></p>
            </div>
            <div className="flex shrink-0 gap-2 sm:mt-3">
              <Link href={`/manage/jobs/${n.id}`} className="btn btn-primary min-h-10" onClick={() => hide(n.id)}>Open<span className="sr-only sm:not-sr-only">&nbsp;job</span></Link>
              <button type="button" className="btn btn-secondary min-h-10" onClick={() => hide(n.id)} aria-label={`Dismiss notification: ${n.title}`}>Dismiss</button>
            </div>
          </div>
        ))}
        {notices.length > MAX_SHOWN && (
          <p className="pointer-events-auto rounded-lg bg-slate-800 px-3 py-2 text-sm text-white">
            {notices.length - MAX_SHOWN} more waiting. <Link className="underline" href="/manage/jobs">Open jobs</Link>
          </p>
        )}
      </section>
    </>
  );
}
