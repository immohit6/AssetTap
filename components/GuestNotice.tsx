import { formatInTimeZone } from "@/lib/time";

/** Shown to guest staff only (the fields are absent for permanent staff): when access ends, or that they can only return items. */
export function GuestNotice({ returnOnly, expiresAt, timezone }: { returnOnly?: boolean; expiresAt?: string | null; timezone: string }) {
  if (returnOnly) {
    return <p role="status" className="rounded-lg bg-amber-100 p-2 text-center text-sm font-medium text-amber-900">Your access has ended. You can return equipment you are holding, but not collect more. Ask a manager if you need more time.</p>;
  }
  if (!expiresAt) return null;
  return <p role="status" className="rounded-lg bg-slate-100 p-2 text-center text-sm text-slate-800">Your access ends {formatInTimeZone(expiresAt, timezone)}.</p>;
}
