import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ENQUIRY_STATUSES, STATUS_LABEL, TYPE_LABEL, parseFilter, replyHref, type EnquiryStatus } from "@/lib/enquiry-inbox";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { setEnquiryStatusAction } from "../platform-actions";

export const metadata: Metadata = { title: "Website enquiries", robots: { index: false, follow: false } };

interface Enquiry {
  id: string; created_at: string; enquiry_type: string; name: string; email: string; organisation: string | null; message: string;
  plan_hint: string | null; equipment_count: number | null; facility_count: number | null; source_path: string | null; status: EnquiryStatus;
}
const TONE = { new: "info", read: "neutral", replied: "success", spam: "warning" } as const;

/** Everything sent through the public website's contact form, newest first. Platform staff only (the database checks the role again). */
export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<{ show?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const filter = parseFilter(sp.show);
  const { supabase } = await requirePlatform("view_customers");
  const { data, error } = await supabase.rpc("platform_list_website_enquiries", { p_limit: 300 });
  if (error) return <Alert tone="danger">Could not load enquiries. Please try again.</Alert>;
  const all = (data ?? []) as Enquiry[];
  const count = (s: EnquiryStatus) => all.filter((e) => e.status === s).length;
  const rows = filter === "all" ? all : all.filter((e) => e.status === filter);
  const tabs: { key: string; label: string; n: number }[] = [
    ...ENQUIRY_STATUSES.map((s) => ({ key: s, label: STATUS_LABEL[s], n: count(s) })),
    { key: "all", label: "All", n: all.length },
  ];
  return (
    <>
      <PageHeader title="Website enquiries" intro="Messages sent through the public website, newest first. Nothing is emailed to you yet, so check here. Reply from your own email, then mark it replied." />
      <Notice ok={sp.ok} error={sp.error} />
      <nav aria-label="Filter enquiries" className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link key={t.key} href={`/platform/enquiries?show=${t.key}`} aria-current={filter === t.key ? "page" : undefined}
            className={`btn min-h-11 ${filter === t.key ? "btn-primary" : "border border-slate-300 bg-white text-slate-800"}`}>
            {t.label} ({t.n})
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={filter === "new" ? "No new enquiries" : "Nothing here"}>
          {filter === "new" ? "When someone uses the contact form on the website, it appears here." : "Try another tab above."}
        </EmptyState>
      ) : (
        <ul className="grid gap-4">
          {rows.map((e) => {
            const href = replyHref(e.email);
            return (
              <li key={e.id}>
                <Card>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold">{e.name}{e.organisation ? `, ${e.organisation}` : ""}</h2>
                    <Badge tone={TONE[e.status]}>{STATUS_LABEL[e.status]}</Badge>
                    <Badge tone="neutral">{TYPE_LABEL[e.enquiry_type] ?? "Enquiry"}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    {platformWhen(e.created_at)} ·{" "}
                    {href ? <a className="break-all font-medium text-brand-700 underline" href={href}>{e.email}</a> : <span className="break-all">{e.email}</span>}
                  </p>
                  {(e.plan_hint || e.facility_count != null || e.equipment_count != null) && (
                    <p className="mt-1 text-sm text-slate-700">
                      {[e.plan_hint && `Interested in: ${e.plan_hint}`, e.facility_count != null && `Facilities: ${e.facility_count}`, e.equipment_count != null && `Items: ${e.equipment_count}`].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  <p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-base">{e.message}</p>
                  <form action={setEnquiryStatusAction} className="mt-3 flex flex-wrap gap-2">
                    <input type="hidden" name="id" value={e.id} />
                    <input type="hidden" name="show" value={filter} />
                    {ENQUIRY_STATUSES.filter((s) => s !== e.status).map((s) => (
                      <SubmitButton key={s} name="status" value={s} pendingText="Saving…"
                        className={`btn min-h-11 ${s === "replied" ? "btn-primary" : "border border-slate-300 bg-white text-slate-800"}`}>
                        {s === "new" ? "Mark as new" : s === "spam" ? "Mark as spam" : `Mark as ${s}`}
                      </SubmitButton>
                    ))}
                  </form>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
