import type { ReactNode } from "react";

/** Nothing here yet: say what it is and what to do first. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-slate-700">{children}</p>}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

/** Grey placeholder block for content that is loading. Hidden from screen readers; the page announces "Loading". */
export function Skeleton({ className = "h-16" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl border border-slate-200 bg-slate-200 ${className}`} />;
}

export function LoadingRegion({ children, label = "Loading…" }: { children: ReactNode; label?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
