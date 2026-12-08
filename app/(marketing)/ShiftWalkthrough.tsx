"use client";

import { useState } from "react";
import { TAGLINE } from "@/lib/site";

const stops = [
  { label: "Collect", time: "6:30 am" },
  { label: "Handover", time: "2:35 pm" },
  { label: "Return", time: "2:42 pm" },
] as const;

const moments = {
  available: {
    stop: 0,
    screen: "Staff phone",
    status: "Available",
    note: "It’s the start of Sam’s shift. The radio is available after Sam scans its label and signs in.",
    details: [["Equipment", "Radio · R-03"], ["Facility", "Wattle House"]],
    action: "Collect radio",
    next: "collected",
  },
  collected: {
    stop: 0,
    screen: "Staff phone",
    status: "Collected",
    note: "Sam now has the radio. The Live board shows who collected it and when it went out.",
    details: [["Held by", "Sam Taylor"], ["Collected at", "6:30 am"]],
    action: "See it at handover",
    next: "overdue",
  },
  overdue: {
    stop: 1,
    screen: "Manager Live board",
    status: "Overdue",
    note: "At handover, the manager can see who has the radio and how long it’s been out. It’s past the care home’s eight-hour limit.",
    details: [["Held by", "Sam Taylor"], ["Out since", "6:30 am · 8 h 5 min ago"]],
    action: "Return radio on tablet",
    next: "returned",
  },
  returned: {
    stop: 2,
    screen: "Shared tablet",
    status: "Returned",
    note: "The tablet confirms the return. The Live board shows the radio as available for the next shift.",
    details: [["Returned at", "2:42 pm"], ["Now", "Available to collect"]],
    action: "Try the shift again",
    next: "available",
  },
} as const;

export default function ShiftWalkthrough() {
  const [current, setCurrent] = useState<keyof typeof moments>("available");
  const moment = moments[current];

  return (
    <section className="wrap shift-example" id="shift-example" aria-labelledby="shift-title">
      <div className="shift-story">
        <h2 id="shift-title">One radio, one shift.</h2>
        <p className="section-intro"><strong>{TAGLINE}</strong> Try the staff and manager experience with a fictional radio at Wattle House.</p>
        <ol className="shift-controls" role="list" aria-label="Shift timeline">
          {stops.map(({ label, time }, index) => (
            <li key={label} aria-current={moment.stop === index ? "step" : undefined}>
              <span aria-hidden="true" className="shift-stop-dot" />
              <span>{label}</span>
              <span className="shift-stop-time">{time}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="shift-stage">
        <div className="shift-preview">
          <div id="shift-preview" aria-live="polite" aria-atomic="true">
            <header className="shift-preview-heading">
              <p>{moment.screen}</p>
              <p>Wattle House</p>
            </header>
            <div className="shift-item">
              <div className="shift-item-heading">
                <h3>Ward radio 03</h3>
                <span className={current === "overdue" ? "shift-status shift-status-overdue" : "shift-status"}>{moment.status}</span>
              </div>
              <dl>
                {moment.details.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            </div>
            <p className="shift-note">{moment.note}</p>
          </div>
          <div className="shift-action">
            <button type="button" className="button" aria-controls="shift-preview" onClick={() => setCurrent(moment.next)}>
              {moment.action}<span className="shift-action-arrow" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
