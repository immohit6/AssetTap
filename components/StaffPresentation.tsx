import type { ReactNode } from "react";

export function focusStaffHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export function StaffHeader({ facility, title, mode }: {
  facility: string;
  title: string;
  mode: "qr" | "tablet";
}) {
  return (
    <header className="mb-6 flex items-center gap-4 border-b border-[#d7e1d9] pb-5 sm:mb-8 sm:gap-5 sm:pb-6">
      <span aria-hidden="true" className="grid size-13 shrink-0 place-items-center rounded-2xl bg-[#123a33] text-[#d6f8e9] shadow-sm sm:size-16">
        {mode === "qr" ? (
          <span className="grid size-6 grid-cols-2 gap-1.5">
            <span className="rounded-[2px] border-2 border-current" />
            <span className="rounded-[2px] border-2 border-current" />
            <span className="rounded-[2px] border-2 border-current" />
            <span className="m-0.5 rounded-[1px] bg-current" />
          </span>
        ) : (
          <span className="grid h-6 w-7 items-end justify-center rounded border-2 border-current pb-0.5">
            <span className="h-0.5 w-1.5 rounded-full bg-current" />
          </span>
        )}
      </span>
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold text-[#42685e]">{facility}</p>
        <h1 className="mt-0.5 break-words text-3xl leading-tight font-bold tracking-tight text-[#123a33] sm:text-4xl">{title}</h1>
      </div>
    </header>
  );
}

export function StaffFeedback({ children, error }: { children?: ReactNode; error?: boolean }) {
  return (
    <div aria-live="polite" aria-atomic="true">
      {children && (
        <p className={error
          ? "rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
          : "rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900"}>
          {children}
        </p>
      )}
    </div>
  );
}

export function StaffConfirmation({ action, asset, time, onDone }: {
  action: string;
  asset?: string;
  time?: string;
  onDone: () => void;
}) {
  return (
    <section className="mx-auto w-full max-w-md overflow-hidden rounded-3xl border border-[#d7e1d9] bg-white text-center shadow-[0_16px_44px_-32px_#123a33]">
      <div role="status" className="bg-[#e8f5ed] px-6 py-8">
        <span aria-hidden="true" className="mx-auto grid size-14 place-items-center rounded-full bg-[#123a33] text-white">
          <span className="mb-1 h-3 w-6 -rotate-45 border-b-2 border-l-2 border-current" />
        </span>
        <h2 ref={focusStaffHeading} tabIndex={-1} className="mt-4 text-3xl font-bold tracking-tight text-[#123a33]">{action}</h2>
        {asset && <p className="mt-1 break-words text-lg font-semibold text-[#123a33]">{asset}</p>}
        {time && <p className="mt-1 text-sm font-medium text-[#42685e]">{time}</p>}
      </div>
      <div className="p-5 sm:p-6">
        <button type="button" className="btn btn-primary min-h-12! w-full rounded-xl!" onClick={onDone}>Done</button>
      </div>
    </section>
  );
}
