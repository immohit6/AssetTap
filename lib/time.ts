/** Timestamps are stored in UTC and always displayed in the facility's time zone. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function zonedParts(value: string | Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { year: get("year"), month: MONTHS[Number(get("month")) - 1] ?? "", day: get("day"), hour: get("hour"), minute: get("minute") };
}

/** "02 Dec 2026, 00:30": same shape as the SQL asset_board.checked_out_local, independent of ICU locale data. */
export function formatInTimeZone(value: string | Date, timeZone: string): string {
  const p = zonedParts(value, timeZone);
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

export function formatTimeOnly(value: string | Date, timeZone: string): string {
  const p = zonedParts(value, timeZone);
  return `${p.hour}:${p.minute}`;
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function offsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The UTC instant at which local calendar date `yyyy-mm-dd` starts in `timeZone` (DST-safe). */
export function zonedDayStartUtc(date: string, timeZone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error("Date must be yyyy-mm-dd");
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  let result = guess - offsetMs(new Date(guess), timeZone);
  result = guess - offsetMs(new Date(result), timeZone); // second pass settles DST edges
  return new Date(result);
}

/** Exclusive upper bound for a local calendar date: the start of the next local day. */
export function zonedDayEndUtc(date: string, timeZone: string): Date {
  const next = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1));
  return zonedDayStartUtc(next.toISOString().slice(0, 10), timeZone);
}

/** Mirror of the SQL asset_display_status(): overdue = checked out for longer than the threshold. */
export function isOverdue(checkedOutAt: string | Date, overdueHours: number, now: Date = new Date()): boolean {
  return now.getTime() - new Date(checkedOutAt).getTime() > overdueHours * 3_600_000;
}

export function formatDuration(from: string | Date, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}
