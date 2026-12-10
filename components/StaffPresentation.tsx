import type { ReactNode, Ref } from "react";
import { formatInTimeZone } from "@/lib/time";

export const staffPanel = "space-y-4 rounded-3xl border border-brand-line bg-white p-5 shadow-[0_12px_30px_-24px_#122b45] sm:p-7";
export const staffPrimary = "btn btn-primary min-h-14! w-full rounded-xl! text-lg!";
export const staffSecondary = "btn btn-secondary min-h-11 w-full rounded-xl!";

export function StaffHeading({ facility, title, tablet = false }: { facility: string; title: string; tablet?: boolean }) {
  return (
    <header className="mb-5 flex items-center gap-4 border-b border-brand-line pb-5 sm:mb-7">
      <span aria-hidden="true" className="grid size-13 shrink-0 place-items-center rounded-2xl bg-brand-900 text-brand-100 sm:size-15">
        {tablet ? (
          <span className="grid h-5.5 w-7 items-end justify-center rounded border-2 border-current pb-0.5">
            <span className="h-0.5 w-1.5 rounded-full bg-current" />
          </span>
        ) : (
          <span className="grid size-6 grid-cols-2 gap-1">
            <span className="rounded-xs border-2 border-current" />
            <span className="rounded-xs border-2 border-current" />
            <span className="rounded-xs border-2 border-current" />
            <span className="m-0.5 rounded-xs bg-current" />
          </span>
        )}
      </span>
      <div className="min-w-0">
        <p className="wrap-anywhere text-sm font-semibold text-brand-muted">{facility}</p>
        <h1 className="mt-0.5 wrap-anywhere text-3xl leading-tight font-bold tracking-tight text-brand-900 sm:text-4xl">{title}</h1>
      </div>
    </header>
  );
}

export function StaffError({ message }: { message?: string | null }) {
  return (
    <div aria-live="assertive" aria-atomic="true">
      {message && <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium text-red-900">{message}</p>}
    </div>
  );
}

export function StaffConfirmation({ action, asset, at, dueAt, timezone, heading, children, onDone }: {
  action: string;
  asset?: string;
  at?: string;
  dueAt?: string | null;
  timezone: string;
  heading: Ref<HTMLHeadingElement>;
  children?: ReactNode;
  onDone: () => void;
}) {
  return (
    <section className="mx-auto max-w-md overflow-hidden rounded-3xl border border-brand-line bg-white text-center shadow-[0_12px_30px_-24px_#122b45]">
      <div role="status" className="bg-brand-100 px-5 py-7 text-brand-900 sm:px-7 sm:py-8">
        <span aria-hidden="true" className="mx-auto grid size-13 place-items-center rounded-full bg-brand-900 text-white">
          <span className="mb-1 h-2.5 w-5 -rotate-45 border-b-2 border-l-2 border-current" />
        </span>
        <h2 ref={heading} tabIndex={-1} aria-describedby={dueAt ? "staff-return-deadline" : undefined}
          className="mt-3 wrap-anywhere text-3xl font-bold tracking-tight outline-none">{action}</h2>
        {asset && <p className="mt-1 wrap-anywhere text-lg font-semibold">{asset}</p>}
        {at && <p className="mt-1 text-sm text-brand-muted">Recorded <time dateTime={at}>{formatInTimeZone(at, timezone)}</time> local time</p>}
        {dueAt && (
          <dl id="staff-return-deadline" className="mt-4 rounded-2xl border border-brand-100 bg-white px-3 py-3 text-brand-900">
            <dt className="text-sm font-bold">Return by</dt>
            <dd className="mt-0.5 text-lg font-bold tabular-nums">
              <time dateTime={dueAt}>{formatInTimeZone(dueAt, timezone)}</time>
              <span className="block text-xs font-normal text-slate-700">Facility time</span>
            </dd>
          </dl>
        )}
      </div>
      <div className="p-5">
        {children && <div className="mb-4 space-y-2 text-sm text-slate-700 empty:hidden">{children}</div>}
        <button type="button" className={staffPrimary} onClick={onDone}>Done</button>
      </div>
    </section>
  );
}
