import Link from "next/link";
import { Icon } from "@/components/StaffPresentation";
import { taskNoticeText, type TaskCounts } from "@/lib/task-summary";

/** One tappable line on the welcome screen: what is due now at this facility, with a link to the list. Hidden when there is nothing to do. */
export function TaskNotice({ counts, href, large = false }: { counts: TaskCounts | null | undefined; href: string; large?: boolean }) {
  const text = taskNoticeText(counts);
  if (!text) return null;
  const overdue = (counts?.overdue ?? 0) > 0;
  return (
    <Link href={href} className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 font-semibold ring-1 ${large ? "text-xl" : "text-lg"} ${overdue ? "bg-amber-50 text-amber-950 ring-amber-300" : "bg-brand-50 text-brand-900 ring-brand-line"}`}>
      <span className="flex items-center gap-3"><Icon name="tasks" className="size-6 shrink-0" /><span>{text}</span></span>
      <span className="shrink-0 underline underline-offset-4">View</span>
    </Link>
  );
}
