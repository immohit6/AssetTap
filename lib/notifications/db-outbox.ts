import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import type { Outbox } from "./drain";
import type { Overrides, QueuedNotification } from "./templates";

/** The real queue: the two worker functions and the alert sweep, called with the server-only service role. */
export const dbOutbox: Outbox = {
  async claim(limit, now) {
    const { data, error } = await adminClient().rpc("claim_notifications", { p_limit: limit, p_now: now.toISOString() });
    if (error) throw new Error("claim_notifications failed");
    return (data ?? []) as QueuedNotification[];
  },
  async complete(id, ok, err, now) {
    const { error } = await adminClient().rpc("complete_notification", { p_id: id, p_ok: ok, p_error: err, p_now: now.toISOString() });
    if (error) throw new Error("complete_notification failed");
  },
  async overrides() {
    const { data, error } = await adminClient().rpc("notification_template_overrides");
    if (error) throw new Error("notification_template_overrides failed");
    return (data ?? {}) as Overrides;
  },
};

/** Marks long-overdue items missing for facilities that chose this (off by default). Safe to run as often as you like. */
export async function autoFlagMissing(now: Date) {
  const { data, error } = await adminClient().rpc("auto_flag_missing", { p_now: now.toISOString() });
  if (error) throw new Error("auto_flag_missing failed");
  return data as { flagged: number; alerts: number };
}

/** Removes finished (sent or permanently failed) queue rows older than 90 days, so recipient addresses are not kept forever. */
export async function purgeOldNotifications(now: Date) {
  const { data, error } = await adminClient().rpc("purge_old_notifications", { p_now: now.toISOString() });
  if (error) throw new Error("purge_old_notifications failed");
  return Number(data ?? 0);
}

/** Tidies abandoned phone reservations. Expiry is decided from the clock whenever anyone asks, so this is housekeeping, not a dependency. */
export async function sweepReservations(now: Date) {
  const { data, error } = await adminClient().rpc("dock_sweep", { p_now: now.toISOString() });
  if (error) throw new Error("dock_sweep failed");
  return Number((data as { expired?: number } | null)?.expired ?? 0);
}

/** Removes failed sign-in records older than 30 days (the daily job does this so quiet systems do not keep them). */
export async function purgeOldPinAttempts(now: Date) {
  const { data, error } = await adminClient().rpc("purge_old_pin_attempts", { p_now: now.toISOString() });
  if (error) throw new Error("purge_old_pin_attempts failed");
  return Number(data ?? 0);
}

export async function sweepAlerts(now: Date) {
  const { data, error } = await adminClient().rpc("sweep_alerts", { p_now: now.toISOString() });
  if (error) throw new Error("sweep_alerts failed");
  return data as { overdue: number; escalated: number; faults: number; maintenance: number };
}

/** Shift handover reminders before a change and escalation when a handover is not confirmed by both sides (each once). */
export async function sweepHandovers(now: Date) {
  const { data, error } = await adminClient().rpc("handover_sweep", { p_now: now.toISOString() });
  if (error) throw new Error("handover_sweep failed");
  return data as { reminders: number; escalations: number };
}

/** Queues manager alerts for recurring tasks (also run every 15 minutes inside the database). Safe to repeat. */
export async function sweepTasks(now: Date) {
  const { data, error } = await adminClient().rpc("task_sweep", { p_now: now.toISOString() });
  if (error) throw new Error("task_sweep failed");
  return data as { reminders: number; missed: number; escalations: number };
}

/** Raises a job for every inspection that has come due (once per plan while a job is open). */
export async function sweepJobs(now: Date) {
  const { data, error } = await adminClient().rpc("sweep_jobs", { p_now: now.toISOString() });
  if (error) throw new Error("sweep_jobs failed");
  return Number(data ?? 0);
}
