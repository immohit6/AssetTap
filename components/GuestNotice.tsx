import { StaffNotice } from "@/components/StaffPresentation";
import { formatInTimeZone } from "@/lib/time";

/** Shown to guest staff only (the fields are absent for permanent staff): when access ends, or that they can only return items. */
export function GuestNotice({ returnOnly, expiresAt, timezone }: { returnOnly?: boolean; expiresAt?: string | null; timezone: string }) {
  if (returnOnly) {
    return <div role="status"><StaffNotice tone="warn">Your access has ended. You can return equipment you are holding, but not collect more. Ask a manager if you need more time.</StaffNotice></div>;
  }
  if (!expiresAt) return null;
  return <div role="status"><StaffNotice>Your access ends {formatInTimeZone(expiresAt, timezone)}.</StaffNotice></div>;
}
