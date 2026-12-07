/** Helpers for inspection plans: turning typed text into a checklist, and describing how urgent a plan is. */

export const MAX_CHECKLIST_ITEMS = 20;
export const MAX_CHECKLIST_ITEM_LENGTH = 120;

/** One checklist item per line. Blank lines are dropped; returns null when something is too long or there are too many. */
export function parseChecklistText(text: string): string[] | null {
  const items = text.split(/\r?\n/).map((l) => l.replace(/[\u0000-\u001f\u007f]/g, " ").trim()).filter(Boolean);
  if (items.length > MAX_CHECKLIST_ITEMS || items.some((i) => i.length > MAX_CHECKLIST_ITEM_LENGTH)) return null;
  return items;
}

export type DueStatus = "overdue" | "soon" | "ok" | "paused";
export const SOON_DAYS = 7;

export function dueStatus(plan: { active: boolean; next_due_at: string }, now: Date = new Date()): DueStatus {
  if (!plan.active) return "paused";
  const due = new Date(plan.next_due_at).getTime();
  if (due <= now.getTime()) return "overdue";
  return due - now.getTime() <= SOON_DAYS * 86_400_000 ? "soon" : "ok";
}

export const DUE_LABEL: Record<DueStatus, string> = { overdue: "Overdue", soon: "Due soon", ok: "On schedule", paused: "Paused" };

export interface PlanRow {
  id: string; asset_id: string; title: string; interval_days: number; checklist: string[]; block_collect: boolean;
  active: boolean; next_due_at: string; last_done_at: string | null; template_id?: string | null; evidence_required?: boolean; plan_type?: string;
}

/** Most urgent first: overdue (oldest due first), then due soon, then on schedule, then paused. */
export function sortPlans<T extends { active: boolean; next_due_at: string }>(plans: T[], now: Date = new Date()): T[] {
  const rank: Record<DueStatus, number> = { overdue: 0, soon: 1, ok: 2, paused: 3 };
  return [...plans].sort((a, b) => rank[dueStatus(a, now)] - rank[dueStatus(b, now)] || a.next_due_at.localeCompare(b.next_due_at));
}

/** Today and 90 days from today as YYYY-MM-DD (UTC), for warranty badges. */
export function warrantyWindow(now: Date = new Date()): { today: string; soon: string } {
  return { today: now.toISOString().slice(0, 10), soon: new Date(now.getTime() + 90 * 86_400_000).toISOString().slice(0, 10) };
}
