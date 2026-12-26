import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TaskNotice } from "@/components/TaskNotice";
import { summariseTasks, taskNoticeText } from "@/lib/task-summary";

describe("tasks due notice on the staff welcome screen", () => {
  it("counts what is open and what is overdue, ignoring anything else in the list", () => {
    expect(summariseTasks([{ overdue: false }, { overdue: true }, {}])).toEqual({ open: 3, overdue: 1 });
    for (const v of [[], null, undefined]) expect(summariseTasks(v)).toEqual({ open: 0, overdue: 0 });
  });
  it("says it in plain words", () => {
    expect(taskNoticeText({ open: 1, overdue: 0 })).toBe("1 task to do");
    expect(taskNoticeText({ open: 3, overdue: 0 })).toBe("3 tasks to do");
    expect(taskNoticeText({ open: 3, overdue: 1 })).toBe("3 tasks to do, 1 overdue");
    expect(taskNoticeText({ open: 1, overdue: 1 })).toBe("1 task to do, overdue");
    expect(taskNoticeText({ open: 2, overdue: 2 })).toBe("2 tasks to do, all overdue");
  });
  it("shows nothing when there is nothing to do", () => {
    for (const c of [null, undefined, { open: 0, overdue: 0 }]) {
      expect(taskNoticeText(c)).toBeNull();
      expect(renderToStaticMarkup(<TaskNotice counts={c} href="/x" />)).toBe("");
    }
  });
  it("is a link to the task list, and turns amber when something is overdue", () => {
    const ok = renderToStaticMarkup(<TaskNotice counts={{ open: 2, overdue: 0 }} href="/a/tok/tasks" />);
    expect(ok).toContain('href="/a/tok/tasks"');
    expect(ok).toContain("2 tasks to do");
    expect(ok).not.toContain("amber");
    expect(renderToStaticMarkup(<TaskNotice counts={{ open: 2, overdue: 1 }} href="/x" />)).toContain("amber");
  });
  it("carries only counts: no task titles or names reach the notice", () => {
    expect(Object.keys(summariseTasks([{ overdue: true, title: "Check fridge" } as never])).sort()).toEqual(["open", "overdue"]);
  });
  it("both welcome screens show it, and the pages hand it the counts (wiring)", () => {
    const phone = readFileSync("components/AssetFlow.tsx", "utf8");
    const tablet = readFileSync("components/KioskFlow.tsx", "utf8");
    expect(phone).toContain("<TaskNotice counts={taskCounts} href={`/a/${token}/tasks`} />");
    expect(tablet).toContain('<TaskNotice counts={taskCounts} href="/kiosk/tasks" large />');
    expect(readFileSync("app/a/[token]/page.tsx", "utf8")).toContain("tasks={summariseTasks(openTasks)}");
    expect(readFileSync("app/kiosk/page.tsx", "utf8")).toContain("tasks={summariseTasks(openTasks)}");
  });
});
