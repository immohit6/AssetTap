/** Pure helpers for fault categories (no server imports, so the staff screen and tests can use them). */
export interface FaultCategory { key: string; label: string }
export const FAULT_NOTE_MAX = 200;

/** How serious staff think it is. The label is chosen here on the server from the key; "safety" starts the note with fixed words the database watches for. */
export const FAULT_SEVERITIES = [
  { key: "minor", label: "Minor: it still works", note: "Minor problem" },
  { key: "major", label: "Major: it does not work properly", note: "Major problem" },
  { key: "safety", label: "Possible safety concern", note: "Possible safety concern" },
] as const;
export type FaultSeverityKey = (typeof FAULT_SEVERITIES)[number]["key"];
export const FAULT_SEVERITY_KEYS = ["minor", "major", "safety"] as const;

/** "Battery problem: it dies after an hour", or just the label, or just the note. Never longer than the note limit. */
export function composeFaultNote(label: string | undefined, note: string | undefined, severity?: string): string | undefined {
  const l = label?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const n = note?.trim();
  const body = l && n ? `${l}: ${n}` : l || n || undefined;
  const sev = FAULT_SEVERITIES.find((x) => x.key === severity)?.note;
  const out = sev ? (body ? `${sev}. ${body}` : sev) : body;
  return out ? out.slice(0, FAULT_NOTE_MAX) : undefined;
}
