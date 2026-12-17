export interface TaskCounts { open: number; overdue: number }

/** Counts for the "tasks due" notice. Takes only what the notice needs, so no titles or names travel with it. */
export function summariseTasks(tasks: { overdue?: boolean }[] | null | undefined): TaskCounts {
  const list = Array.isArray(tasks) ? tasks : [];
  return { open: list.length, overdue: list.filter((t) => t.overdue === true).length };
}

/** Plain-English line for the notice, or null when there is nothing to do (the notice is then not shown). */
export function taskNoticeText(c: TaskCounts | null | undefined): string | null {
  if (!c || c.open <= 0) return null;
  const base = `${c.open} ${c.open === 1 ? "task" : "tasks"} to do`;
  if (c.overdue <= 0) return base;
  return c.overdue === c.open ? (c.open === 1 ? "1 task to do, overdue" : `${c.open} tasks to do, all overdue`) : `${base}, ${c.overdue} overdue`;
}
