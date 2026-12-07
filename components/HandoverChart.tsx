"use client";

import { useState } from "react";

export type BoardAsset = { id: string; name: string; category: string; short_code: string; state: string; holder: string | null; shift: string | null; due_at: string | null };

const SEGMENTS: { key: string; label: string; color: string }[] = [
  { key: "available", label: "Available", color: "#059669" },
  { key: "out", label: "Out (on time)", color: "#2563eb" },
  { key: "overdue", label: "Overdue", color: "#dc2626" },
  { key: "faulty", label: "Faulty", color: "#d97706" },
  { key: "missing", label: "Missing", color: "#6b21a8" },
];

/** Pie chart of every item by state. Each slice and each legend entry is a button that lists the items in it. */
export function HandoverChart({ assets, timeZone }: { assets: BoardAsset[]; timeZone: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const counts = SEGMENTS.map((s) => ({ ...s, n: assets.filter((a) => a.state === s.key).length })).filter((s) => s.n > 0);
  const total = counts.reduce((t, s) => t + s.n, 0);
  const shown = selected ? assets.filter((a) => a.state === selected) : [];
  const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-AU", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "");

  const starts = counts.map((_, i) => counts.slice(0, i).reduce((t, s) => t + s.n, 0));
  const slices = counts.map((s, i) => {
    const sweep = (s.n / total) * Math.PI * 2;
    const start = -Math.PI / 2 + (starts[i]! / total) * Math.PI * 2;
    const angle = start + sweep;
    const [x1, y1] = [50 + 45 * Math.cos(start), 50 + 45 * Math.sin(start)];
    const [x2, y2] = [50 + 45 * Math.cos(angle), 50 + 45 * Math.sin(angle)];
    const d = s.n === total ? "M50 5 A45 45 0 1 1 49.99 5 Z" : `M50 50 L${x1} ${y1} A45 45 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`;
    return { ...s, d };
  });

  if (total === 0) return <p className="card text-slate-700">No equipment at this facility yet.</p>;
  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-6">
        <svg viewBox="0 0 100 100" className="h-44 w-44 shrink-0" role="img" aria-label={`Equipment by state: ${counts.map((s) => `${s.n} ${s.label.toLowerCase()}`).join(", ")}`}>
          {slices.map((s) => (
            <path key={s.key} d={s.d} fill={s.color} stroke="#fff" strokeWidth={selected === s.key ? 3 : 1}
              opacity={selected && selected !== s.key ? 0.45 : 1} className="cursor-pointer" onClick={() => setSelected(selected === s.key ? null : s.key)}>
              <title>{`${s.label}: ${s.n}`}</title>
            </path>
          ))}
        </svg>
        <ul className="grid gap-2" aria-label="Show the items in a group">
          {counts.map((s) => (
            <li key={s.key}>
              <button type="button" aria-pressed={selected === s.key} onClick={() => setSelected(selected === s.key ? null : s.key)}
                className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-1 text-left ${selected === s.key ? "border-slate-900 bg-slate-100" : "border-slate-200"}`}>
                <span aria-hidden="true" className="inline-block h-4 w-4 rounded-sm" style={{ background: s.color }} />
                <span className="font-semibold">{s.n}</span> <span>{s.label}</span>
                <span className="text-sm text-slate-600">({Math.round((s.n / total) * 100)}%)</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div aria-live="polite">
        {selected && (
          <div className="mt-4">
            <h3 className="mb-2 font-semibold">{SEGMENTS.find((s) => s.key === selected)?.label} ({shown.length})</h3>
            <ul className="divide-y divide-slate-200">
              {shown.map((a) => (
                <li key={a.id} className="py-2">
                  <a className="font-medium underline" href={`/manage/assets/${a.id}`}>{a.name}</a>
                  <span className="text-sm text-slate-600"> {a.short_code}</span>
                  {a.holder && <span className="block text-sm text-slate-700">With {a.holder}{a.shift ? ` (${a.shift} shift)` : ""}{a.due_at ? `, due ${fmt(a.due_at)}` : ""}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
