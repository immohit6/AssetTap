import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { verifyBearer } from "@/lib/job-auth";
import { logServerError } from "@/lib/log";
import { runSteps } from "@/lib/jobs/steps";
import { drainOutbox } from "@/lib/notifications/drain";
import { dbOutbox } from "@/lib/notifications/db-outbox";
import { configuredSender } from "@/lib/notifications/sender";
import { drainAccountNotices } from "@/lib/notifications/account-notices";
import { drainOwnerNotices } from "@/lib/notifications/owner-notices";
import { getContacts } from "@/lib/company";
import { routingFor } from "@/lib/notifications/streams";

export const dynamic = "force-dynamic";

/**
 * Sends the e-mail that is already queued: alerts, account notices and owner notices. Nothing is looked for or queued here: the database
 * does that every 15 minutes (public.run_frequent_sweeps) and then calls this route (public.request_send_job), because the free Vercel
 * plan allows only one cron a day. Same secret as the daily job; with no secret configured it refuses everyone. Safe to call often:
 * the queue hands each message out once, and the provider ignores a repeated idempotency key.
 */
async function run(request: NextRequest) {
  const env = serverEnv();
  if (!verifyBearer(request.headers.get("authorization"), env.CRON_SECRET)) return new NextResponse("Not found", { status: 404 });
  const sender = configuredSender();
  if (!sender) return NextResponse.json({ ok: true, sent: 0, note: "No e-mail provider is connected, so nothing was sent." });
  try {
    const contacts = await getContacts();
    const routing = routingFor(contacts);
    const steps = await runSteps([
      { name: "send_notifications", run: () => drainOutbox({ outbox: dbOutbox, sender, appUrl: env.APP_URL, routing }) },
      { name: "send_account_notices", run: () => drainAccountNotices(sender, env.APP_URL, contacts.support, routing) },
      { name: "send_owner_notices", run: () => drainOwnerNotices(sender, env.APP_URL, routing) },
    ]);
    const failed = steps.filter((x) => !x.ok);
    for (const f of failed) logServerError("send_job_step_failed", { message: `${f.name}: ${f.error}` });
    return NextResponse.json({ ok: failed.length === 0, failed: failed.map((x) => x.name), sent: steps.find((x) => x.name === "send_notifications")?.value },
      { status: failed.length === 0 ? 200 : 500 });
  } catch (e) {
    logServerError("send_job_failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
