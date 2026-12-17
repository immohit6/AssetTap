import { PrintButton } from "@/components/PrintButton";
import { reportPresets } from "@/lib/utilisation";

/** The date controls shared by the report screens: quick presets, exact dates, CSV download and "print or save as PDF". Presets keep any other filters in `keep`. */
export function ReportRange({ range, today, exportHref, keep = {}, children }: {
  range: { from: string; to: string }; today: string; exportHref: string; keep?: Record<string, string>; children?: React.ReactNode;
}) {
  const extra = Object.entries(keep).filter(([, v]) => v).map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("");
  return (
    <div className="no-print mb-4 space-y-3">
      <nav aria-label="Quick date ranges" className="flex flex-wrap gap-2">
        {reportPresets(today).map((p) => {
          const current = p.from === range.from && p.to === range.to;
          return <a key={p.label} href={`?from=${p.from}&to=${p.to}${extra}`} aria-current={current ? "true" : undefined}
            className={`btn ${current ? "btn-primary" : "btn-secondary"}`}>{p.label}</a>;
        })}
      </nav>
      <form method="get" className="card flex flex-wrap items-end gap-3">
        <div><label htmlFor="from" className="label">From</label><input id="from" name="from" type="date" defaultValue={range.from} className="field" /></div>
        <div><label htmlFor="to" className="label">To (included)</label><input id="to" name="to" type="date" defaultValue={range.to} className="field" /></div>
        {children}
        {Object.entries(keep).map(([k, v]) => v && !children ? <input key={k} type="hidden" name={k} value={v} /> : null)}
        <button className="btn btn-primary">Show</button>
        <a className="btn btn-secondary" href={exportHref}>Download CSV</a>
        <PrintButton label="Print or save as PDF" secondary />
      </form>
    </div>
  );
}
