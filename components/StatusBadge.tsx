const STYLES: Record<string, { label: string; cls: string }> = {
  available: { label: "Available", cls: "bg-emerald-100 text-emerald-900 ring-emerald-600" },
  checked_out: { label: "Checked out", cls: "bg-sky-100 text-sky-900 ring-sky-600" },
  overdue: { label: "Overdue", cls: "bg-red-100 text-red-900 ring-red-600" },
  faulty: { label: "Faulty", cls: "bg-amber-100 text-amber-900 ring-amber-600" },
  retired: { label: "Retired", cls: "bg-slate-200 text-slate-800 ring-slate-500" },
};
export function StatusBadge({ status }: { status: string }) {
  const s = STYLES[status] ?? { label: status, cls: "bg-slate-100 text-slate-800 ring-slate-400" };
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ring-inset ${s.cls}`}>{s.label}</span>;
}
export const STATUS_LABELS = Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, v.label]));
