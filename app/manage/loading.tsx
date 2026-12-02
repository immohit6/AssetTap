/** Shown immediately while a manager page loads, so a click always feels answered. */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="mb-4 h-8 w-48 animate-pulse rounded bg-slate-200" />
      <div className="mb-6 h-4 w-80 max-w-full animate-pulse rounded bg-slate-200" />
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-xl border border-slate-200 bg-white" />)}
      </div>
    </div>
  );
}
