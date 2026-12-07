/** Pure helpers for fault categories (no server imports, so the staff screen and tests can use them). */
export interface FaultCategory { key: string; label: string }
export const FAULT_NOTE_MAX = 200;

/** "Battery problem: it dies after an hour", or just the label, or just the note. Never longer than the note limit. */
export function composeFaultNote(label: string | undefined, note: string | undefined): string | undefined {
  const l = label?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const n = note?.trim();
  const out = l && n ? `${l}: ${n}` : l || n || undefined;
  return out ? out.slice(0, FAULT_NOTE_MAX) : undefined;
}
