"use client";

import { useState } from "react";
import { Chip, type Tone } from "./screens";

type Filter = "all" | "ok" | "out" | "overdue" | "fault";

const items: { name: string; detail: string; tone: Tone; status: string }[] = [
  { name: "Ward phone 12", detail: "On the charging shelf", tone: "ok", status: "Available" },
  { name: "Ward radio 03", detail: "Held by Sam Taylor, due 3:00 pm", tone: "out", status: "Checked out" },
  { name: "Medication room key", detail: "Held by Jo Mitchell, due 2:30 pm", tone: "overdue", status: "Overdue 22 min" },
  { name: "Tablet 02", detail: "On the charging shelf", tone: "ok", status: "Available" },
  { name: "Floor phone 04", detail: "Fault reported by Priya Nair", tone: "fault", status: "Awaiting repair" },
];

const filters: { id: Filter; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "ok", label: "Available" },
  { id: "out", label: "Checked out" },
  { id: "overdue", label: "Overdue" },
  { id: "fault", label: "Faults" },
];

/** A sample live board for the managers page. Fictional data; the filters work so visitors can feel how the real board narrows things down. */
export default function ManagerBoard() {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = items.filter((item) => filter === "all" || item.tone === filter);
  const count = (id: Filter) => items.filter((item) => id === "all" || item.tone === id).length;
  return (
    <div className="board">
      <div className="board-head">
        <div><h2>Live board</h2><p>Harbourbank Hospital · 3:22 pm</p></div>
        <span className="board-tag">Fictional example</span>
      </div>
      <div role="group" aria-label="Filter the sample board" className="board-filters">
        {filters.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label}<span>{count(id)}</span>
          </button>
        ))}
      </div>
      <ul className="board-rows" aria-live="polite">
        {shown.map((item) => (
          <li key={item.name} className={item.tone === "overdue" ? "is-alert" : undefined}>
            <div><b>{item.name}</b><small>{item.detail}</small></div>
            <Chip tone={item.tone}>{item.status}</Chip>
          </li>
        ))}
      </ul>
    </div>
  );
}
