import type { ReactNode } from "react";

/**
 * Pictures of AssetTap screens for the public site. Every name, item and time here is fictional and the site says so next to each one.
 * They are drawn in HTML so they stay sharp, translate well and need no image files.
 */

export type Tone = "ok" | "out" | "overdue" | "fault";

export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

export function Device({ kind, title, place, children, className = "" }: { kind: "phone" | "tablet" | "board"; title: string; place: string; children: ReactNode; className?: string }) {
  return (
    <div className={`device device-${kind} ${className}`}>
      <div className="device-bar"><strong>{title}</strong><span>{place}</span></div>
      <div className="device-body">{children}</div>
    </div>
  );
}

export function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="facts">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

export function PhoneCollected({ item = "Ward phone 12", holder = "Alex Morgan", collected = "7:00 am", due = "3:00 pm", place = "Harbourbank Hospital" }: { item?: string; holder?: string; collected?: string; due?: string; place?: string }) {
  return (
    <Device kind="phone" title="Staff phone" place={place}>
      <div className="mock-item"><b>{item}</b><Chip tone="out">Collected</Chip></div>
      <Facts rows={[["Held by", holder], ["Collected at", collected], ["Due back", due]]} />
      <p className="mock-confirm"><i aria-hidden="true">✓</i> Collected. Have a good shift.</p>
    </Device>
  );
}

export function BoardOverdue({ item = "Ward phone 12", holder = "Alex Morgan", due = "3:00 pm", now = "3:05 pm", place = "Harbourbank Hospital", late = "5 min overdue" }: { item?: string; holder?: string; due?: string; now?: string; place?: string; late?: string }) {
  return (
    <Device kind="board" title={`Live board · ${now}`} place={place}>
      <ul className="mock-rows">
        <li className="is-alert"><div><b>{item}</b><small>Held by {holder}, due {due}</small></div><Chip tone="overdue">{late}</Chip></li>
        <li><div><b>Ward radio 03</b><small>Held by Sam Taylor, due 3:00 pm</small></div><Chip tone="out">Checked out</Chip></li>
        <li><div><b>Tablet 02</b><small>On the charging shelf</small></div><Chip tone="ok">Available</Chip></li>
      </ul>
    </Device>
  );
}

export function TabletReturned({ item = "Ward phone 12", returned = "3:12 pm", place = "Harbourbank Hospital" }: { item?: string; returned?: string; place?: string }) {
  return (
    <Device kind="tablet" title="Shared tablet" place={place}>
      <div className="mock-item"><b>{item}</b><Chip tone="ok">Returned</Chip></div>
      <Facts rows={[["Returned at", returned], ["Ready for", "The next shift"]]} />
      <p className="mock-confirm"><i aria-hidden="true">✓</i> Returned. Thanks, Alex.</p>
    </Device>
  );
}

export function PhoneHandOver() {
  return (
    <Device kind="phone" title="Hand over" place="Wattle House">
      <div className="mock-item"><b>Floor radio 03</b><Chip tone="out">Held by Sam</Chip></div>
      <p className="mock-line">Offer to</p>
      <div className="mock-pick"><span>Jo Mitchell</span><span aria-hidden="true">PM shift</span></div>
      <p className="mock-confirm is-wait"><i aria-hidden="true">…</i> Waiting for Jo to sign in and accept.</p>
    </Device>
  );
}

export function TabletShiftHandover() {
  return (
    <Device kind="tablet" title="Shift handover" place="Harbourbank Hospital">
      <ul className="mock-rows">
        <li><div><b>Outgoing: AM shift</b><small>Alex Morgan confirmed 3:04 pm</small></div><Chip tone="ok">Confirmed</Chip></li>
        <li><div><b>Incoming: PM shift</b><small>Waiting for Priya Nair</small></div><Chip tone="out">Waiting</Chip></li>
      </ul>
      <p className="mock-note"><span>Handover note</span>Radio 03 battery is low. Charger is at the station.</p>
    </Device>
  );
}
