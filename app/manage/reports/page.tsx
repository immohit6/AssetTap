import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { ReportRange } from "@/components/ReportRange";
import { byCategory, idleItems, loadUtilisation, localToday, parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reports" };

const fmt = (n: number) => n.toLocaleString("en-AU", { maximumFractionDigits: 1 });

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, facility } = await getManagerContext();
  const sp = await searchParams;
  const range = parseReportRange(sp, facility.timezone);
  const today = localToday(facility.timezone);
  const { report, error } = await loadUtilisation(supabase, facility.id, range);
  const everything = report?.by_asset ?? [];
  const allCategories = [...new Set(everything.map((r) => r.category || "No category"))].sort((x, y) => x.localeCompare(y));
  const wanted = typeof sp.category === "string" ? sp.category : "";
  const category = allCategories.includes(wanted) ? wanted : "";
  const items = category ? everything.filter((r) => (r.category || "No category") === category) : everything;
  const busiest = [...items].sort((a, b) => b.hours_out - a.hours_out || b.collections - a.collections).slice(0, 10);
  const idle = idleItems(items);
  const categories = byCategory(items);
  const maxHours = Math.max(0, ...categories.map((c) => Number(c.hours_out)));
  const totalCollections = items.reduce((n, r) => n + r.collections, 0);
  const totalHours = items.reduce((n, r) => n + Number(r.hours_out), 0);

  return (
    <>
      <PageHeader title="Reports" intro={`How equipment was used at ${facility.name}. Days and shifts follow ${facility.timezone}.`} />
      <p className="mb-3"><Link className="underline" href="/manage/reports/operations">Operations report: inspections, tasks, quarantine and repairs</Link></p>
      <ReportRange range={range} today={today} keep={{ category }} exportHref={`/manage/reports/export?from=${range.from}&to=${range.to}`}>
        <div><label htmlFor="category" className="label">Equipment category</label>
          <select id="category" name="category" className="field" defaultValue={category}><option value="">All categories</option>{allCategories.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
      </ReportRange>
      {error || !report ? <Alert tone="danger">The report could not be loaded. Choose a range of up to 400 days and try again.</Alert> : (
        <div className="space-y-6">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Card as="div"><p className="text-xs font-medium text-slate-700 sm:text-sm">Collections</p><p className="text-2xl font-semibold tabular-nums sm:text-3xl">{totalCollections}</p></Card>
            <Card as="div"><p className="text-xs font-medium text-slate-700 sm:text-sm">Hours out</p><p className="text-2xl font-semibold tabular-nums sm:text-3xl">{fmt(totalHours)}</p></Card>
            <Card as="div"><p className="text-xs font-medium text-slate-700 sm:text-sm">Idle items</p><p className="text-2xl font-semibold tabular-nums sm:text-3xl">{idle.length}</p></Card>
          </div>

          <Card title="Busiest items (most hours out)">
            {busiest.length === 0 ? <p className="text-slate-700">No equipment yet.</p> : (
              <div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
                <caption className="sr-only">Busiest items</caption>
                <thead role="rowgroup" className="bg-slate-100"><tr role="row"><th role="columnheader" scope="col" className="p-2">Item</th><th role="columnheader" scope="col" className="p-2">Category</th><th role="columnheader" scope="col" className="p-2">Collections</th><th role="columnheader" scope="col" className="p-2">Hours out</th></tr></thead>
                <tbody role="rowgroup" className="divide-y divide-slate-200">{busiest.map((r) => <tr role="row" key={r.asset_id}><th role="rowheader" scope="row" className="p-2 font-semibold">{r.name}</th><td role="cell" className="p-2"><span className="record-label" aria-hidden="true">Category</span>{r.category || "–"}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Collections</span>{r.collections}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Hours out</span>{fmt(Number(r.hours_out))}</td></tr>)}</tbody>
              </table></div>
            )}
          </Card>

          <Card title="Idle equipment (not collected at all in this period)">
            {idle.length === 0 ? <p className="text-slate-700">Every item was used.</p> : <ul className="columns-1 gap-6 sm:columns-2">{idle.map((r) => <li key={r.asset_id}>{r.name}{r.category ? <span className="text-slate-600"> ({r.category})</span> : null}</li>)}</ul>}
          </Card>

          <Card title="By category">
            <ul className="mb-4 space-y-2" aria-hidden="true">
              {categories.map((c) => (
                <li key={c.category} className="grid grid-cols-[8rem_1fr_4rem] items-center gap-2 text-sm">
                  <span className="truncate">{c.category}</span>
                  <span className="h-3 rounded bg-slate-100"><span className="block h-3 rounded bg-brand-700" style={{ width: `${maxHours > 0 ? Math.max(2, Math.round((Number(c.hours_out) / maxHours) * 100)) : 0}%` }} /></span>
                  <span className="text-right tabular-nums">{fmt(Number(c.hours_out))} h</span>
                </li>
              ))}
            </ul>
            <p className="mb-2 text-sm text-slate-700">Bars compare hours out by category; the table below has the exact figures.</p>
            <div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
              <caption className="sr-only">Use by category</caption>
              <thead role="rowgroup" className="bg-slate-100"><tr role="row"><th role="columnheader" scope="col" className="p-2">Category</th><th role="columnheader" scope="col" className="p-2">Items</th><th role="columnheader" scope="col" className="p-2">Collections</th><th role="columnheader" scope="col" className="p-2">Hours out</th></tr></thead>
              <tbody role="rowgroup" className="divide-y divide-slate-200">{categories.map((c) => <tr role="row" key={c.category}><th role="rowheader" scope="row" className="p-2 font-semibold">{c.category}</th><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Items</span>{c.items}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Collections</span>{c.collections}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Hours out</span>{fmt(c.hours_out)}</td></tr>)}</tbody>
            </table></div>
          </Card>

          {category && <Alert tone="info">Showing {category} only. The shift and day tables below cover all categories.</Alert>}
          <Card title="By shift (collections)">
            {report.by_shift.length === 0 ? <p className="text-slate-700">No collections in this period.</p> : <ul className="space-y-1">{report.by_shift.map((s) => <li key={s.shift}><strong>{s.shift}</strong>: {s.collections}</li>)}</ul>}
          </Card>

          <Card title="By day">
            <div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
              <caption className="sr-only">Use by day</caption>
              <thead role="rowgroup" className="bg-slate-100"><tr role="row"><th role="columnheader" scope="col" className="p-2">Day</th><th role="columnheader" scope="col" className="p-2">Collections</th><th role="columnheader" scope="col" className="p-2">Hours out</th></tr></thead>
              <tbody role="rowgroup" className="divide-y divide-slate-200">{report.by_day.map((d) => <tr role="row" key={d.day}><th role="rowheader" scope="row" className="p-2 font-semibold">{d.day}</th><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Collections</span>{d.collections}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Hours out</span>{fmt(Number(d.hours_out))}</td></tr>)}</tbody>
            </table></div>
          </Card>
        </div>
      )}
    </>
  );
}
