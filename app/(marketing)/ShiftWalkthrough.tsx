"use client";

import { useState } from "react";
import { TAGLINE } from "@/lib/site";

const moments = [
  {
    label: "Collect",
    time: "6:30 am",
    screen: "Staff phone",
    status: "Collected",
    tone: "recorded",
    note: "Sam scans the radio’s QR label, signs in and taps Collect. The radio appears on the Live board with Sam’s name and the time it went out.",
    details: [["Held by", "Sam Taylor"], ["Collected at", "6:30 am"]],
  },
  {
    label: "Handover",
    time: "2:35 pm",
    screen: "Manager Live board",
    status: "Overdue",
    tone: "overdue",
    note: "At handover, the manager can see who has the radio and how long it’s been out. It’s past the care home’s eight-hour limit.",
    details: [["Held by", "Sam Taylor"], ["Out since", "6:30 am · 8 h 5 min ago"]],
  },
  {
    label: "Return",
    time: "2:42 pm",
    screen: "Shared tablet",
    status: "Returned",
    tone: "recorded",
    note: "Sam chooses the radio under Items you hold and taps Return. The tablet confirms the return, and the Live board shows the radio as available.",
    details: [["Returned at", "2:42 pm"], ["Now", "Available to collect"]],
  },
] as const;

export default function ShiftWalkthrough() {
  const [current, setCurrent] = useState(0);
  const moment = moments[current]!;

  return (
    <section className="wrap shift-example" id="shift-example" aria-labelledby="shift-title">
      <div className="shift-story">
        <h2 id="shift-title">One radio, one shift.</h2>
        <p className="section-intro"><strong>{TAGLINE}</strong> Follow Ward radio 03 through a fictional care-home shift.</p>
        <ol className="shift-controls" role="list" aria-label="Choose a moment in the shift">
          {moments.map(({ label, time }, index) => (
            <li key={label}>
              <button
                type="button"
                aria-pressed={current === index}
                aria-controls="shift-preview"
                onClick={() => setCurrent(index)}
              >
                <span>{label}</span>
                <span>{time}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="shift-stage">
        <div className="shift-preview" id="shift-preview" aria-live="polite" aria-atomic="true">
          <header className="shift-preview-heading">
            <p>{moment.screen}</p>
            <p>Wattle House</p>
          </header>
          <div className="shift-item">
            <div className="shift-item-heading">
              <h3>Ward radio 03</h3>
              <span className={`shift-status shift-status-${moment.tone}`}>{moment.status}</span>
            </div>
            <dl>
              {moment.details.map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </div>
          <p className="shift-note">{moment.note}</p>
        </div>
      </div>
    </section>
  );
}
