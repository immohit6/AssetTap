import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { verifyBearer } from "@/lib/job-auth";
import { logServerError } from "@/lib/log";
import { runSteps } from "@/lib/jobs/steps";
import { drainOutbox } from "@/lib/notifications/drain";
import { autoFlagMissing, dbOutbox, purgeOldNotifications, purgeOldPinAttempts, sweepAlerts, sweepHandovers, sweepJobs, sweepReservations, sweepTasks } from "@/lib/notifications/db-outbox";
import { adminClient } from "@/lib/supabase/admin";
import { purgeEvidence } from "@/lib/evidence-storage";
import { syncAllFacilityQuantities } from "@/lib/billing/facility-quantity";
import { drainRetiredAccounts, drainStorageCleanup } from "@/lib/org-delete";
import { configuredSender } from "@/lib/notifications/sender";
import { drainAccountNotices } from "@/lib/notifications/account-notices";
import { drainOwnerNotices } from "@/lib/notifications/owner-notices";
import { getContacts } from "@/lib/company";
import { routingFor } from "@/lib/notifications/streams";

export const dynamic = "force-dynamic";

/**
 * Scheduled job (see `crons` in vercel.json): look for overdue equipment and new faults (queued once per person), then send what is due.
 * Protected by a shared secret; with no secret configured it refuses everyone. With no e-mail provider connected it
 * still queues alerts, but sends nothing, and says so.
 */
async function run(request: NextRequest) {
  const env = serverEnv();
  if (!verifyBearer(request.headers.get("authorization"), env.CRON_SECRET)) return new NextResponse("Not found", { status: 404 });
  try {
    const now = new Date();
    const sender = configuredSender();
    const contacts = await getContacts();
    const routing = routingFor(contacts);   // which address each kind of email comes from (owner portal, Company details)
    // Each step is isolated: one failing never stops the others (see lib/jobs/steps.ts). Order matters only where noted.
    const steps = await runSteps([
      { name: "plan_versions_activate", run: async () => { const { data, error } = await adminClient().rpc("plan_versions_activate_due"); if (error) throw error; return data; } },   // scheduled price changes whose day has come
      { name: "auto_flag_missing", run: () => autoFlagMissing(now) },     // before the alert sweep, so flagged items are not also reported as overdue
      { name: "sweep_alerts", run: () => sweepAlerts(now) },
      { name: "sweep_handovers", run: () => sweepHandovers(now) },
      { name: "sweep_tasks", run: () => sweepTasks(now) },
      { name: "sweep_jobs", run: () => sweepJobs(now) },
      { name: "purge_notifications", run: () => purgeOldNotifications(now) },   // keeps e-mail addresses from piling up in finished queue rows
      { name: "purge_pin_attempts", run: () => purgeOldPinAttempts(now) },
      { name: "sweep_reservations", run: () => sweepReservations(now) },
      { name: "billing_quantities", run: () => syncAllFacilityQuantities() },   // catches any facility added or archived while Stripe was unreachable
      { name: "storage_cleanup", run: () => drainStorageCleanup(200) },   // retries photo files of deleted customers until they are really gone
      { name: "retire_accounts", run: () => drainRetiredAccounts() },   // sign-ins left with no organisation for 30 days
      { name: "purge_evidence", run: () => purgeEvidence(now) },   // inspection photos past 12 months (unless kept)
      ...(sender ? [
        { name: "send_notifications", run: () => drainOutbox({ outbox: dbOutbox, sender, appUrl: env.APP_URL, routing }) },
        { name: "send_account_notices", run: () => drainAccountNotices(sender, env.APP_URL, contacts.support, routing) },
        { name: "send_owner_notices", run: () => drainOwnerNotices(sender, env.APP_URL, routing) },   // retries any plan-change e-mail that failed when sent straight away
      ] : []),
    ]);
    const failed = steps.filter((x) => !x.ok);
    for (const f of failed) logServerError("notification_job_step_failed", { message: `${f.name}: ${f.error}` });
    const { error: recordError } = await adminClient().rpc("record_job_run", { p_job: "daily", p_ok: failed.length === 0, p_detail: steps.map((x) => ({ name: x.name, ok: x.ok, ms: x.ms, error: x.error ?? null })) });
    if (recordError) logServerError("job_run_record_failed", recordError);
    const value = (n: string) => steps.find((x) => x.name === n)?.value;
    return NextResponse.json({ ok: failed.length === 0, failed: failed.map((x) => x.name), steps: steps.map((x) => ({ name: x.name, ok: x.ok, ms: x.ms })),
      queued: { alerts: value("sweep_alerts"), missing_flagged: (value("auto_flag_missing") as { flagged?: number } | undefined)?.flagged, handovers: value("sweep_handovers"), tasks: value("sweep_tasks") },
      sent: sender ? value("send_notifications") : 0, ...(sender ? {} : { note: "No e-mail provider is connected, so nothing was sent." }) }, { status: failed.length === 0 ? 200 : 500 });
  } catch (e) {
    logServerError("notification_job_failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** Vercel Cron calls with GET (and sends `Authorization: Bearer <CRON_SECRET>`); other schedulers may use POST. Same work, same secret. */
export const GET = run;
export const POST = run;
