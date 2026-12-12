/** Health checks and alert thresholds shown to the platform owner. Pure: the page passes in what the database snapshot says. Anything we cannot measure is "not_configured", never guessed. */
export type HealthLevel = "ok" | "warning" | "critical" | "not_configured";
export interface HealthSnapshot {
  database: boolean; last_job: { at: string; ok: boolean } | null; failed_jobs_7d: number;
  outbox_pending: number; outbox_oldest_minutes: number; outbox_dead: number; suspended_orgs: number;
  controls: Record<string, { enabled: boolean; reason: string | null; changed_at: string }>;
}
export interface HealthCheck { id: string; label: string; level: HealthLevel; detail: string; threshold: string }

/** Thresholds are deliberately plain numbers in one place so the owner can read them and the tests can pin them. */
export const THRESHOLDS = { jobStaleHours: 36, jobFailedWeekWarn: 1, jobFailedWeekCritical: 3, outboxOldestWarnMin: 60, outboxOldestCriticalMin: 24 * 60, outboxDeadWarn: 1, outboxDeadCritical: 10 } as const;

export function evaluate(h: HealthSnapshot, nowMs = Date.now()): HealthCheck[] {
  const t = THRESHOLDS; const out: HealthCheck[] = [];
  out.push({ id: "database", label: "Database", level: h.database ? "ok" : "critical", detail: h.database ? "Answering." : "Not answering.", threshold: "Must answer." });
  const ageH = h.last_job ? (nowMs - Date.parse(h.last_job.at)) / 3_600_000 : null;
  out.push({ id: "daily_job", label: "Daily job", level: ageH === null || ageH > t.jobStaleHours ? "warning" : h.last_job!.ok ? "ok" : "warning",
    detail: ageH === null ? "Has not reported yet." : `Last ran ${Math.floor(ageH)} hours ago and ${h.last_job!.ok ? "all steps worked" : "some steps failed"}.`, threshold: `Warn if it has not run for ${t.jobStaleHours} hours.` });
  out.push({ id: "job_failures", label: "Failed job runs (7 days)", level: h.failed_jobs_7d >= t.jobFailedWeekCritical ? "critical" : h.failed_jobs_7d >= t.jobFailedWeekWarn ? "warning" : "ok",
    detail: `${h.failed_jobs_7d} failed.`, threshold: `Warn at ${t.jobFailedWeekWarn}, critical at ${t.jobFailedWeekCritical}.` });
  out.push({ id: "outbox_age", label: "Oldest waiting alert", level: h.outbox_pending === 0 ? "ok" : h.outbox_oldest_minutes >= t.outboxOldestCriticalMin ? "critical" : h.outbox_oldest_minutes >= t.outboxOldestWarnMin ? "warning" : "ok",
    detail: h.outbox_pending === 0 ? "Nothing waiting." : `${h.outbox_pending} waiting, oldest ${h.outbox_oldest_minutes} minutes.`, threshold: `Warn at ${t.outboxOldestWarnMin} minutes, critical at 24 hours.` });
  out.push({ id: "outbox_dead", label: "Alerts that gave up", level: h.outbox_dead >= t.outboxDeadCritical ? "critical" : h.outbox_dead >= t.outboxDeadWarn ? "warning" : "ok",
    detail: `${h.outbox_dead} gave up.`, threshold: `Warn at ${t.outboxDeadWarn}, critical at ${t.outboxDeadCritical}.` });
  const on = Object.entries(h.controls).filter(([, c]) => c.enabled).map(([k]) => k.replace(/_/g, " "));
  out.push({ id: "controls", label: "Emergency controls", level: on.length ? "warning" : "ok", detail: on.length ? `On: ${on.join(", ")}.` : "All off (normal running).", threshold: "Warn while any is on, so it is not forgotten." });
  // Not measurable from inside the app. Shown honestly so nobody assumes they are watched.
  for (const [id, label, why] of [
    ["uptime", "Website uptime", "No external uptime monitor is connected."],
    ["errors", "Error rate", "No error-tracking service is connected."],
    ["email", "E-mail delivery", "No e-mail provider is connected (alerts appear in the app only)."],
    ["backups", "Database backups", "Backup status is not readable from the app. Check it in Supabase."],
    ["webhook", "Stripe notifications", "Live Stripe is not switched on."],
  ] as const) out.push({ id, label, level: "not_configured", detail: why, threshold: "Needs a service the owner chooses." });
  return out;
}
export const worst = (cs: HealthCheck[]): HealthLevel => cs.some((c) => c.level === "critical") ? "critical" : cs.some((c) => c.level === "warning") ? "warning" : "ok";
