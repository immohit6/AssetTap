import { describe, expect, it } from "vitest";
import { analyseShiftSchedule, durationText, storedClockTime, SUGGESTED_SHIFTS, supportsTimeInput } from "@/components/shift-schedule";

describe("shift settings preview", () => {
  it("shows the suggested timings as three equal shifts with three handover windows", () => {
    const schedule = analyseShiftSchedule(SUGGESTED_SHIFTS);
    expect(schedule.shifts.map(shift => durationText(shift.duration))).toEqual(["8 h 15 min", "8 h 15 min", "8 h 15 min"]);
    expect(schedule.shifts.map(shift => shift.overnight)).toEqual([false, false, true]);
    expect(schedule.overlaps.map(overlap => overlap.minutes)).toEqual([15, 15, 15]);
    expect(schedule.doubles.map(({ first, next, endsFollowingDay }) => [first.name, next.name, endsFollowingDay])).toEqual([
      ["AM", "PM", false],
      ["PM", "Night", true],
      ["Night", "AM", true],
    ]);
  });

  it("counts a handover that spans midnight with the same pair limit as the save contract", () => {
    const night = { name: "Night", start: "21:00", end: "03:00" };
    const edge = analyseShiftSchedule([night, { name: "Late", start: "23:00", end: "01:00" }]);
    expect(edge.overlaps[0]?.minutes).toBe(120);
    expect(edge.overlaps[0]?.segments).toEqual([{ start: 0, end: 60 }, { start: 1380, end: 1440 }]);
    expect(edge.hasLongOverlap).toBe(false);
    expect(analyseShiftSchedule([night, { name: "Late", start: "23:00", end: "01:01" }]).hasLongOverlap).toBe(true);
  });

  it("detects three shifts overlapping even when each pair is inside the limit", () => {
    const schedule = analyseShiftSchedule([
      { name: "One", start: "22:00", end: "01:15" },
      { name: "Two", start: "23:30", end: "04:00" },
      { name: "Three", start: "00:00", end: "01:00" },
    ]);
    expect(schedule.hasLongOverlap).toBe(false);
    expect(schedule.hasThreeAtOnce).toBe(true);
  });

  it("flags incomplete, duplicate and zero-length shifts while blank rows are optional", () => {
    const schedule = analyseShiftSchedule([
      { name: "Night", start: "23:00", end: "07:00" },
      { name: " night ", start: "06:00", end: "06:00" },
      { name: "Relief", start: "", end: "10:00" },
      { name: "", start: "", end: "" },
    ]);
    expect(schedule.problems).toEqual([
      { name: "Give each shift a different name." },
      { name: "Give each shift a different name.", end: "Choose an end time different from the start time." },
      { start: "Choose a start time." },
      {},
    ]);
  });

  it("preserves saved precision that can be represented in a time input", () => {
    expect(storedClockTime("07:00:00")).toBe("07:00");
    expect(storedClockTime("07:00:45")).toBe("07:00:45");
    expect(supportsTimeInput("07:00:45")).toBe(true);
    expect(supportsTimeInput("24:00")).toBe(false);
  });
});
