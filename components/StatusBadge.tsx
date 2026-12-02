import { Badge, type Tone } from "@/components/ui";

const STYLES: Record<string, { label: string; tone: Tone }> = {
  available: { label: "Available", tone: "success" },
  checked_out: { label: "Checked out", tone: "info" },
  overdue: { label: "Overdue", tone: "danger" },
  faulty: { label: "Faulty", tone: "warning" },
  missing: { label: "Missing", tone: "danger" },
  retired: { label: "Retired", tone: "neutral" },
};
export function StatusBadge({ status }: { status: string }) {
  const s = STYLES[status] ?? { label: status, tone: "neutral" as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}
export const STATUS_LABELS = Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, v.label]));
