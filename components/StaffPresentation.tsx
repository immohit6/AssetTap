import type { ReactNode, Ref } from "react";
import Link from "next/link";
import { formatInTimeZone } from "@/lib/time";

/**
 * The look of every staff screen: large touch targets (at least 56 px, the main action 64 px), big readable type, one clear
 * main action per screen, and calm colour. Presentation only. Nothing here decides what a person is allowed to do.
 */
export const staffPanel = "space-y-5 rounded-[28px] bg-white p-5 shadow-[0_24px_56px_-32px_rgba(18,43,69,.55)] ring-1 ring-brand-line sm:p-8";
export const staffPrimary = "btn btn-primary min-h-16! w-full rounded-2xl! text-xl! font-bold! shadow-[0_14px_28px_-16px_rgba(0,101,93,.85)]";
export const staffSecondary = "btn btn-secondary min-h-14! w-full rounded-2xl! text-lg! font-semibold!";
export const staffQuiet = "inline-flex min-h-12 w-full items-center justify-center rounded-2xl px-4 text-lg font-semibold text-brand-700 underline-offset-4 hover:underline disabled:opacity-60";
export const staffInput = "field h-16 rounded-2xl! border-2! bg-brand-paper! px-4! text-xl!";

const ICON = "size-7 shrink-0";
export function Icon({ name, className = ICON }: { name: "scan" | "tablet" | "check" | "alert" | "info" | "swap" | "flag" | "clock" | "arrow" | "tasks" | "inspect" | "key"; className?: string }) {
  const p = { className, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "scan": return <svg {...p}><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><path d="M7 12h10" /></svg>;
    case "tablet": return <svg {...p}><rect x="5" y="3" width="14" height="18" rx="2.5" /><path d="M11 18h2" /></svg>;
    case "check": return <svg {...p} strokeWidth={3}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
    case "alert": return <svg {...p}><path d="M12 8v5M12 16.5v.01" /><path d="M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" /></svg>;
    case "info": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></svg>;
    case "swap": return <svg {...p}><path d="M4 8h14l-3-3M20 16H6l3 3" /></svg>;
    case "flag": return <svg {...p}><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>;
    case "clock": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "arrow": return <svg {...p} strokeWidth={3}><path d="m9 5 7 7-7 7" /></svg>;
    case "tasks": return <svg {...p}><path d="m4 6.5 1.8 1.8L9 5M4 12.5l1.8 1.8L9 11M4 18.5l1.8 1.8L9 17" /><path d="M13 7h7M13 13h7M13 19h7" /></svg>;
    case "inspect": return <svg {...p}><rect x="5" y="4" width="14" height="17" rx="2.5" /><path d="M9 4V3h6v1M9 13l2 2 4-4" /></svg>;
    case "key": return <svg {...p}><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M16 7l3 3" /></svg>;
  }
}

export function StaffHeading({ facility, title, tablet = false, icon }: { facility: string; title: string; tablet?: boolean; icon?: "scan" | "tablet" | "tasks" | "inspect" | "key" }) {
  return (
    <header className="mb-6 flex items-center gap-4 sm:mb-8">
      <span aria-hidden="true" className="grid size-16 shrink-0 place-items-center rounded-[20px] bg-brand-900 text-brand-100 shadow-[0_14px_28px_-16px_rgba(18,43,69,.9)] sm:size-18">
        <Icon name={icon ?? (tablet ? "tablet" : "scan")} className="size-8" />
      </span>
      <div className="min-w-0">
        <p className="wrap-anywhere text-base font-semibold text-brand-muted">{facility}</p>
        <h1 className="mt-0.5 wrap-anywhere text-3xl leading-tight font-extrabold tracking-tight text-brand-900 sm:text-4xl">{title}</h1>
      </div>
    </header>
  );
}

type Tone = "good" | "mine" | "warn" | "neutral";
const PILL: Record<Tone, string> = {
  good: "bg-emerald-100 text-emerald-950", mine: "bg-brand-900 text-white", warn: "bg-amber-100 text-amber-950", neutral: "bg-slate-200 text-slate-900",
};
/** One word that says what state the item is in, readable from arm's length. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <p className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-lg font-bold ${PILL[tone]}`}>
      <span aria-hidden="true" className="size-2.5 rounded-full bg-current" />{children}
    </p>
  );
}

/** A calm explanation for an item that cannot be used right now. The message text is passed in unchanged. */
export function StaffNotice({ tone = "neutral", children }: { tone?: "neutral" | "warn"; children: ReactNode }) {
  return (
    <p className={`flex items-start gap-3 rounded-2xl px-4 py-4 text-lg font-semibold ${tone === "warn" ? "bg-amber-50 text-amber-950 ring-1 ring-amber-200" : "bg-slate-100 text-slate-900"}`}>
      <Icon name={tone === "warn" ? "alert" : "info"} className="mt-0.5 size-6 shrink-0" /><span>{children}</span>
    </p>
  );
}

export function StaffError({ message }: { message?: string | null }) {
  return (
    <div aria-live="assertive" aria-atomic="true">
      {message && (
        <p className="flex items-start gap-3 rounded-2xl border-2 border-red-300 bg-red-50 px-4 py-3.5 text-lg font-semibold text-red-950">
          <Icon name="alert" className="mt-0.5 size-6 shrink-0 text-red-700" /><span>{message}</span>
        </p>
      )}
    </div>
  );
}

/** A large tappable choice with an icon, for the less common actions (hand over, report a fault). The name is just the title. */
export function StaffActionTile({ icon, children, onClick, disabled, tone = "plain" }: {
  icon: "swap" | "flag"; children: ReactNode; onClick: () => void; disabled?: boolean; tone?: "plain" | "danger";
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={`flex min-h-20 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 px-3 py-3 text-center text-lg font-bold disabled:opacity-60 ${tone === "danger" ? "border-red-200 bg-red-50 text-red-900 enabled:hover:bg-red-100" : "border-brand-line bg-white text-brand-900 enabled:hover:border-brand-outline enabled:hover:bg-brand-50"}`}>
      <Icon name={icon} /><span>{children}</span>
    </button>
  );
}

/** The six-dot PIN indicator: shows how many digits are in without ever showing them. Decoration only; the real input stays. */
export function PinDots({ length, max = 6 }: { length: number; max?: number }) {
  return (
    <div aria-hidden="true" className="staff-pin-dots">
      {Array.from({ length: max }, (_, i) => <span key={i} data-on={i < length} />)}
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
    <section className="mx-auto max-w-md overflow-hidden rounded-[28px] bg-white text-center shadow-[0_24px_56px_-32px_rgba(18,43,69,.55)] ring-1 ring-brand-line">
      <div role="status" className="bg-brand-100 px-5 py-9 text-brand-900 sm:px-7">
        <span aria-hidden="true" className="staff-pop mx-auto grid size-20 place-items-center rounded-full bg-brand-700 text-white shadow-[0_16px_30px_-14px_rgba(0,101,93,.9)]">
          <Icon name="check" className="size-10" />
        </span>
        <h2 ref={heading} tabIndex={-1} aria-describedby={dueAt ? "staff-return-deadline" : undefined}
          className="mt-5 wrap-anywhere text-4xl font-extrabold tracking-tight outline-none">{action}</h2>
        {asset && <p className="mt-2 wrap-anywhere text-xl font-semibold">{asset}</p>}
        {at && <p className="mt-1 text-base text-brand-muted">Recorded <time dateTime={at}>{formatInTimeZone(at, timezone)}</time> local time</p>}
        {dueAt && (
          <dl id="staff-return-deadline" className="mt-6 rounded-3xl bg-white px-4 py-4 text-brand-900 ring-1 ring-brand-line">
            <dt className="flex items-center justify-center gap-2 text-base font-bold"><Icon name="clock" className="size-5" />Return by</dt>
            <dd className="mt-1 text-3xl font-extrabold tabular-nums">
              <time dateTime={dueAt}>{formatInTimeZone(dueAt, timezone)}</time>
              <span className="block text-sm font-normal text-slate-700">Facility time</span>
            </dd>
          </dl>
        )}
      </div>
      <div className="p-5 sm:p-6">
        {children && <div className="mb-5 space-y-2 text-base text-slate-700 empty:hidden">{children}</div>}
        <button type="button" className={staffPrimary} onClick={onDone}>Done</button>
      </div>
    </section>
  );
}

/** A full-screen message for a label or tablet that cannot be used (invalid label, tablet not set up). The heading and text are passed in unchanged. */
export function StaffMessage({ title, children, icon = "alert" }: { title: string; children?: ReactNode; icon?: "alert" | "tablet" | "info" }) {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <section className={`${staffPanel} text-center`}>
        <span aria-hidden="true" className="mx-auto grid size-20 place-items-center rounded-full bg-brand-100 text-brand-900"><Icon name={icon} className="size-10" /></span>
        <h1 className="text-3xl leading-tight font-extrabold tracking-tight text-brand-900">{title}</h1>
        {children && <div className="space-y-3 text-lg text-slate-800">{children}</div>}
      </section>
    </div>
  );
}

/** The quiet "back" link at the foot of a staff page. */
export function StaffBackLink({ href, children }: { href: string; children: ReactNode }) {
  return <p className="mt-6 text-center"><Link className="inline-flex min-h-14 items-center justify-center rounded-2xl px-5 text-lg font-semibold text-brand-700 underline underline-offset-4" href={href}>{children}</Link></p>;
}
