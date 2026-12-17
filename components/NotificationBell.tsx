import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

/** Link to the notification centre with the number of unread alerts. Streams in on its own; a failure just shows no number. */
export async function NotificationBell() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_unread_notifications");
  const n = typeof data === "number" ? data : 0;
  return (
    <Link href="/manage/notifications" className="btn btn-secondary min-h-11">
      Notifications{n > 0 && <><span className="ml-2 rounded-full bg-red-700 px-2 text-xs font-semibold text-white">{n > 99 ? "99+" : n}</span><span className="sr-only"> unread</span></>}
    </Link>
  );
}
