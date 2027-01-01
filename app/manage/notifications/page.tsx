import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { serverEnv } from "@/lib/env";
import { toCentreItem, type CentreRow } from "@/lib/notifications/centre";
import { channelStatus } from "@/lib/notifications/channels";
import { createClient } from "@/lib/supabase/server";
import { markAllReadAction } from "./actions";

export const metadata: Metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

/** The person's own alerts from the last 30 days (overdue, faults, tasks, warranty and more), the same ones that would be emailed. Respects their own choices in Settings. */
export default async function NotificationsPage() {
  await getJobsContext();
  const supabase = await createClient();
  const [res, ov] = await Promise.all([supabase.rpc("my_notifications", { p_limit: 50 }), supabase.rpc("notification_template_overrides")]);
  if (res.error || !res.data) return <Alert tone="danger">Could not load your notifications. Please try again.</Alert>;
  const data = res.data as unknown as { unread: number; items: CentreRow[] };
  const overrides = ov.error || !ov.data ? {} : (ov.data as Record<string, { subject: string; intro: string }>);
  const appUrl = serverEnv().APP_URL;
  const items = data.items.map((r) => toCentreItem(r, appUrl, overrides));
  const email = channelStatus().find((c) => c.channel === "email");
  return (
    <>
      <PageHeader title="Notifications" intro="Alerts from the last 30 days that were sent to you. You choose which kinds you get in Settings; safety alerts are always included. Asset Tap is not an emergency alarm: for an emergency, follow your facility's own procedure." />
      {!email?.enabled && <Alert tone="info" className="mb-4">Email alerts are not switched on yet, so this page is where your alerts appear.</Alert>}
      {data.unread > 0 && <form action={markAllReadAction} className="mb-4"><SubmitButton pendingText="Saving…" className="btn btn-secondary">Mark all {data.unread} as read</SubmitButton></form>}
      {items.length === 0 ? <EmptyState title="No notifications">When something needs your attention it will appear here.</EmptyState> : (
        <ul className="space-y-3">
          {items.map((n) => (
            <li key={n.id}><Card as="div" className={n.urgent ? "border-2 border-red-600" : n.read ? "" : "border-2 border-brand-600"}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-semibold">{n.title}</p>
                <span className="flex gap-2">{n.urgent && <Badge tone="danger">Safety</Badge>}{!n.read && <Badge tone="info">New</Badge>}</span>
              </div>
              {n.body && <p className="mt-1 text-slate-700">{n.body}</p>}
              <p className="mt-1 text-sm text-slate-600">{n.facility} · {new Date(n.at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })}{n.href && <> · <Link className="underline" href={n.href}>Open</Link></>}</p>
            </Card></li>
          ))}
        </ul>
      )}
    </>
  );
}
