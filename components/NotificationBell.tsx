import { cache } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

/** One lookup per request, however many bells the page shows (the phone header and the desktop top bar). */
const unreadCount = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_unread_notifications");
  return typeof data === "number" ? data : 0;
});

/** Link to the notification centre with the number of unread alerts. Streams in on its own; a failure just shows no number. */
export async function NotificationBell() {
  const n = await unreadCount();
  return (
    <Link href="/manage/notifications" className="btn workspace-tool min-h-11">
      <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" /></svg>
      Notifications{n > 0 && <><span className="rounded-full bg-red-700 px-2 text-xs font-semibold text-white">{n > 99 ? "99+" : n}</span><span className="sr-only"> unread</span></>}
    </Link>
  );
}
