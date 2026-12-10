export interface ShiftTimes {
  name: string;
  start: string;
  end: string;
}

type ShiftField = keyof ShiftTimes;
type RowProblems = Partial<Record<ShiftField, string>>;

export const SHIFT_SLOTS = 4; // saveRulesAction reads the four indexed form rows.
export const MINUTES_PER_DAY = 1440;
export const HANDOVER_LIMIT_MINUTES = 120;

export const SUGGESTED_SHIFTS: readonly ShiftTimes[] = [
  { name: "AM", start: "07:00", end: "15:15" },
  { name: "PM", start: "15:00", end: "23:15" },
  { name: "Night", start: "23:00", end: "07:15" },
];

export function storedClockTime(value: string): string {
  return /^\d{2}:\d{2}:00(?:\.0+)?$/.test(value) ? value.slice(0, 5) : value;
}

export function supportsTimeInput(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(value);
}

interface Segment {
  start: number;
  end: number;
}

interface TimedShift {
  index: number;
  name: string;
  start: number;
  end: number;
  duration: number;
  overnight: boolean;
  segments: Segment[];
}

interface Overlap {
  first: TimedShift;
  second: TimedShift;
  minutes: number;
  segments: Segment[];
}

interface FollowingShift {
  first: TimedShift;
  next: TimedShift;
  endsFollowingDay: boolean;
}

const toMinutes = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + Number(time.slice(6)) / 60;

export function durationText(minutes: number): string {
  const wholeMinutes = Math.floor(minutes + 0.000001);
  const hours = Math.floor(wholeMinutes / 60);
  const remainder = wholeMinutes % 60;
  if (wholeMinutes === 0) return "Under 1 min";
  return [hours ? `${hours} h` : "", remainder ? `${remainder} min` : ""].filter(Boolean).join(" ");
}

export function clockLabel(minute: number): string {
  const hours = String(Math.floor(minute / 60)).padStart(2, "0");
  return `${hours}:${String(Math.floor(minute % 60)).padStart(2, "0")}`;
}

export function hasShiftInput(shift: ShiftTimes): boolean {
  return Boolean(shift.name.trim() || shift.start || shift.end);
}

/** The existing save contract measures handover overlap in local clock minutes. */
export function analyseShiftSchedule(rows: readonly ShiftTimes[]) {
  const problems: RowProblems[] = rows.map(() => ({}));
  const names = new Map<string, number>();
  const shifts: TimedShift[] = [];
  const coverage = new Uint8Array(MINUTES_PER_DAY);

  rows.forEach((row, index) => {
    if (!hasShiftInput(row)) return;
    const issues = problems[index]!;
    const name = row.name.trim();
    const key = name.toLowerCase();
    if (!name || name.length > 40) issues.name = "Enter a shift name of up to 40 characters.";
    else if (name.includes("|")) issues.name = "Remove the vertical bar from the name.";
    else if (names.has(key)) {
      issues.name = "Give each shift a different name.";
      problems[names.get(key)!]!.name = issues.name;
    } else names.set(key, index);

    if (!supportsTimeInput(row.start)) issues.start = "Choose a start time.";
    if (!supportsTimeInput(row.end)) issues.end = "Choose an end time.";
    if (issues.start || issues.end) return;

    const start = toMinutes(row.start);
    const end = toMinutes(row.end);
    if (start === end) {
      issues.end = "Choose an end time different from the start time.";
      return;
    }

    const overnight = end < start;
    const segments = overnight ? [{ start, end: MINUTES_PER_DAY }, { start: 0, end }] : [{ start, end }];
    const duration = end - start + (overnight ? MINUTES_PER_DAY : 0);
    shifts.push({ index, name: name || `Shift ${index + 1}`, start, end, duration, overnight, segments });
    for (const segment of segments) {
      for (let minute = Math.floor(segment.start); minute < Math.floor(segment.end); minute++) coverage[minute]!++;
    }
  });

  const overlaps: Overlap[] = [];
  for (let i = 0; i < shifts.length; i++) {
    const first = shifts[i]!;
    for (const second of shifts.slice(i + 1)) {
      const segments = first.segments.flatMap(a => second.segments.flatMap(b => {
        const start = Math.max(Math.floor(a.start), Math.floor(b.start));
        const end = Math.min(Math.floor(a.end), Math.floor(b.end));
        return start < end ? [{ start, end }] : [];
      })).sort((a, b) => a.start - b.start);
      const minutes = segments.reduce((total, segment) => total + segment.end - segment.start, 0);
      if (minutes) overlaps.push({ first, second, minutes, segments });
    }
  }

  const sorted = [...shifts].sort((a, b) => a.start - b.start);
  const doubles: FollowingShift[] = [];
  for (const first of sorted) {
    if (!overlaps.some(pair => pair.first === first || pair.second === first)) continue;
    const choices = sorted.filter(shift => shift.name !== first.name);
    const later = choices.find(shift => shift.start > first.start);
    const next = later ?? choices[0];
    // If competing shifts start at the same moment, the returned pairing is not certain.
    if (!next || choices.some(shift => shift !== next && shift.start === next.start)) continue;
    doubles.push({ first, next, endsFollowingDay: !later || next.overnight });
  }

  return {
    shifts,
    problems,
    overlaps,
    doubles,
    hasThreeAtOnce: coverage.some(total => total > 2),
    hasLongOverlap: overlaps.some(pair => pair.minutes > HANDOVER_LIMIT_MINUTES),
  };
}
