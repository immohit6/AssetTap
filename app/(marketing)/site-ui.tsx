import type { ReactNode } from "react";

/** A small arrow used inside links and buttons. Decorative, so hidden from screen readers. */
export function Arrow() {
  return (
    <svg className="arrow" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M3.5 9h10M9.5 4.5 14 9l-4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The four-tile AssetTap mark, drawn small for bullets and badges. */
export function Tiles() {
  return (
    <svg className="tiles" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <rect x="1" y="1" width="5" height="5" rx="1" fill="currentColor" />
      <rect x="8" y="1" width="5" height="5" rx="1" fill="currentColor" />
      <rect x="1" y="8" width="5" height="5" rx="1" fill="currentColor" />
      <rect x="8" y="8" width="5" height="5" rx="1.6" fill="currentColor" opacity=".5" />
    </svg>
  );
}

export function Check() {
  return (
    <svg className="check" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="9" fill="currentColor" opacity=".14" />
      <path d="m5.2 9.3 2.5 2.5 5.1-5.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface RibbonMarker {
  /** Minutes after midnight. */
  at: number;
  label: string;
  tone?: "out" | "overdue" | "ok";
}

const HOUR = 60;
const DAY = 24 * HOUR;
const OVERLAP = 15;

/** Labels near either end of the strip are anchored to that end so they never spill outside their container. */
const edge = (pct: number) => (pct < 12 ? " is-start" : pct > 88 ? " is-end" : "");

/** Position along a 24 hour strip that starts one hour before the first shift. */
const position = (minutes: number, axisStart: number) => ((((minutes - axisStart) % DAY) + DAY) % DAY) / DAY * 100;

/**
 * The AssetTap "shift ribbon": a 24 hour strip split into AM, PM and Night shifts, with the 15 minute handover overlaps marked.
 * It is a picture of the idea that equipment changes hands at the seams between shifts. Purely visual, so it is hidden from screen readers;
 * pages describe the same thing in words next to it.
 */
export function ShiftRibbon({ firstShiftStart = 7 * HOUR, markers = [], cursor, cursorLabel, labels = true, label }: { firstShiftStart?: number; markers?: RibbonMarker[]; cursor?: number | null; cursorLabel?: string; labels?: boolean; label?: ReactNode }) {
  const axisStart = firstShiftStart - HOUR;
  const shifts = [
    { key: "am", name: "AM", from: firstShiftStart, to: firstShiftStart + 8 * HOUR + OVERLAP },
    { key: "pm", name: "PM", from: firstShiftStart + 8 * HOUR, to: firstShiftStart + 16 * HOUR + OVERLAP },
    { key: "night", name: "Night", from: firstShiftStart + 16 * HOUR, to: firstShiftStart + 24 * HOUR + OVERLAP },
  ];
  const segments = shifts.flatMap((shift) => {
    const left = position(shift.from, axisStart);
    const width = ((shift.to - shift.from) / DAY) * 100;
    if (left + width <= 100) return [{ ...shift, left, width, wrap: false }];
    // The night shift runs past the end of the strip, so the rest of it appears again at the start.
    return [
      { ...shift, left, width: 100 - left, wrap: false },
      { ...shift, left: 0, width: left + width - 100, wrap: true },
    ];
  });
  const seams = [shifts[1]!.from, shifts[2]!.from, firstShiftStart + 24 * HOUR].map((m) => position(m, axisStart));
  return (
    <div className="ribbon" aria-hidden="true">
      <div className="ribbon-track">
        {segments.map((s) => (
          <span key={`${s.key}${s.wrap ? "-wrap" : ""}`} className={`ribbon-band ribbon-${s.key}`} style={{ left: `${s.left}%`, width: `${s.width}%` }}>
            {!s.wrap && <span>{s.name}</span>}
          </span>
        ))}
        {seams.map((left) => <span key={left} className="ribbon-seam" style={{ left: `${left}%` }} />)}
        {markers.map((m) => (
          <span key={m.label} className={`ribbon-marker${m.tone ? ` ribbon-marker-${m.tone}` : ""}${edge(position(m.at, axisStart))}`} style={{ left: `${position(m.at, axisStart)}%` }}>
            <i />
            {labels && <b>{m.label}</b>}
          </span>
        ))}
        {cursor != null && <span className={`ribbon-cursor${edge(position(cursor, axisStart))}`} style={{ left: `${position(cursor, axisStart)}%` }}>{cursorLabel && <b>{cursorLabel}</b>}</span>}
      </div>
      {label && <p className="ribbon-caption">{label}</p>}
    </div>
  );
}
