"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { dismissJobNoticeAction, getJobNoticesAction, type JobNotice } from "@/app/manage/job-actions";

const POLL_MS = 20_000;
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
      <section aria-label="Notifications" aria-live="polite" className="no-print pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
        {notices.map((n) => (
          <div key={n.id} role="status" className={`pointer-events-auto rounded-xl border-2 bg-white p-4 shadow-lg ${n.priority === "urgent" ? "border-red-600" : "border-amber-500"}`}>
            <p className="text-sm font-semibold uppercase tracking-wide text-slate-600">{KIND[n.kind] ?? "New job"}{n.priority === "urgent" ? " · Urgent" : ""}</p>
            <p className="mt-1 font-semibold">{n.title}</p>
            <p className="text-sm text-slate-700">{n.asset_name} <span className="font-mono">({n.short_code})</span></p>
            <div className="mt-3 flex gap-2">
              <Link href={`/manage/jobs/${n.id}`} className="btn btn-primary min-h-10" onClick={() => hide(n.id)}>Open job</Link>
              <button type="button" className="btn btn-secondary min-h-10" onClick={() => hide(n.id)} aria-label={`Dismiss notification: ${n.title}`}>Dismiss</button>
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
