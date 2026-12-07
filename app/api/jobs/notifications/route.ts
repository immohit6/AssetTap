import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { verifyBearer } from "@/lib/job-auth";
import { logServerError } from "@/lib/log";
import { drainOutbox } from "@/lib/notifications/drain";
import { autoFlagMissing, dbOutbox, purgeOldNotifications, purgeOldPinAttempts, sweepAlerts, sweepHandovers, sweepJobs, sweepReservations, sweepTasks } from "@/lib/notifications/db-outbox";
import { adminClient } from "@/lib/supabase/admin";
import { purgeEvidence } from "@/lib/evidence-storage";
import { configuredSender } from "@/lib/notifications/sender";
import { drainAccountNotices } from "@/lib/notifications/account-notices";
import { drainOwnerNotices } from "@/lib/notifications/owner-notices";
import { SUPPORT_EMAIL } from "@/lib/site";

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
    const { data: versionsActivated, error: versionsError } = await adminClient().rpc("plan_versions_activate_due");   // scheduled price changes whose day has come
    if (versionsError) logServerError("plan_versions_activate_failed", versionsError);
    const missing = await autoFlagMissing(now);   // first, so items it flags are not also reported as overdue
    const queued = { ...(await sweepAlerts(now)), missing_flagged: missing.flagged, handovers: await sweepHandovers(now), tasks: await sweepTasks(now) };
    const jobsRaised = await sweepJobs(now);
    const purged = await purgeOldNotifications(now); // keeps e-mail addresses from piling up in finished queue rows
    const purgedAttempts = await purgeOldPinAttempts(now);
    const reservationsExpired = await sweepReservations(now);
    const { purged: photosPurged } = await purgeEvidence(now);   // inspection photos past 12 months (unless kept)
    const sender = configuredSender();
    if (!sender) return NextResponse.json({ ok: true, queued, jobsRaised, purged, purgedAttempts, reservationsExpired, photosPurged, versionsActivated, sent: 0, note: "No e-mail provider is connected, so nothing was sent." }, { status: 200 });
    const result = await drainOutbox({ outbox: dbOutbox, sender, appUrl: env.APP_URL });
    const accountNotices = await drainAccountNotices(sender, env.APP_URL, SUPPORT_EMAIL);
    const ownerNotices = await drainOwnerNotices(sender, env.APP_URL);   // retries any plan-change e-mail that failed when sent straight away
    return NextResponse.json({ ok: true, queued, jobsRaised, purged, purgedAttempts, reservationsExpired, photosPurged, versionsActivated, ...result, accountNotices, ownerNotices });
  } catch (e) {
    logServerError("notification_job_failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** Vercel Cron calls with GET (and sends `Authorization: Bearer <CRON_SECRET>`); other schedulers may use POST. Same work, same secret. */
export const GET = run;
export const POST = run;
