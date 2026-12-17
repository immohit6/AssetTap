import { describe, expect, it } from "vitest";
import { buildNav } from "@/lib/manage-nav";

const all = () => true;
const only = (...p: string[]) => (x: string) => p.includes(x);
const links = (g: ReturnType<typeof buildNav>) => g.flatMap((x) => x.items.map((i) => i.href));

/** Every link the old flat menu offered to a full-permission manager. Nobody may lose one in the regrouping. */
const OLD = ["/manage", "/manage/jobs", "/manage/assets", "/manage/staff", "/manage/maintenance", "/manage/tasks", "/manage/quarantine", "/manage/history", "/manage/kiosks", "/manage/reports", "/manage/audit", "/manage/settings",
  "/manage/overview", "/manage/facilities", "/manage/guests", "/manage/equipment", "/manage/templates", "/manage/readiness", "/manage/handover", "/manage/team", "/manage/welcome", "/manage/account/security", "/manage/billing"];

describe("manager menu", () => {
  it("has seven groups and keeps every earlier link for a full-permission manager of several facilities", () => {
    const g = buildNav({ can: all, facilityCount: 2 });
    expect(g.map((x) => x.label)).toEqual(["Today", "Equipment", "People", "Inspections and tasks", "Reports and records", "Facility", "Account"]);
    expect(links(g).sort()).toEqual([...OLD].sort());
  });
  it("never lists a link twice", () => { const l = links(buildNav({ can: all, facilityCount: 3 })); expect(new Set(l).size).toBe(l.length); });
  it("hides what a person cannot use", () => {
    const l = links(buildNav({ can: only("view"), facilityCount: 1 }));
    for (const gated of ["/manage/guests", "/manage/equipment", "/manage/team", "/manage/billing", "/manage/overview", "/manage/facilities"]) expect(l).not.toContain(gated);
    expect(l).toContain("/manage"); expect(l).toContain("/manage/settings");
  });
  it("a single-facility manager sees no 'All facilities'", () => expect(links(buildNav({ can: all, facilityCount: 1 }))).not.toContain("/manage/overview"));
  it("people who only work jobs get a short menu", () => {
    const l = links(buildNav({ can: only("work_jobs"), facilityCount: 1 }));
    expect(l).toEqual(["/manage/jobs", "/manage/account/security"]);
    expect(links(buildNav({ can: only("work_jobs", "manage_jobs"), facilityCount: 1 }))).toContain("/manage/maintenance");
  });
});
