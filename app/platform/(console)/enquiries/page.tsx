import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ENQUIRY_STATUSES, STATUS_LABEL, TYPE_LABEL, parseFilter, replyHref, type EnquiryFilter, type EnquiryStatus } from "@/lib/enquiry-inbox";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { setEnquiryStatusAction } from "../platform-actions";

export const metadata: Metadata = { title: "Website enquiries", robots: { index: false, follow: false } };

interface Enquiry {
  id: string; created_at: string; enquiry_type: string; name: string; email: string; organisation: string | null; message: string;
  plan_hint: string | null; equipment_count: number | null; facility_count: number | null; status: EnquiryStatus;
}
const TONE = { new: "info", read: "neutral", replied: "success", spam: "warning" } as const;
const FILTER_LABEL = { ...STATUS_LABEL, all: "All" };
const EMPTY_TITLE = { new: "No new enquiries", read: "No read enquiries", replied: "No replies marked yet", spam: "No spam enquiries", all: "No website enquiries yet" };
const LIST_LIMIT = 300;
const inboxHref = (filter: EnquiryFilter) => `/platform/enquiries?show=${filter}`;

function EnquiryCard({ enquiry, filter }: { enquiry: Enquiry; filter: EnquiryFilter }) {
  const { id, name, organisation, email, status, created_at, enquiry_type, message, plan_hint, facility_count, equipment_count } = enquiry;
  const href = replyHref(email);
  const details = [
    { label: "Plan interest", value: plan_hint },
    { label: "Facilities", value: facility_count },
    { label: "Equipment items", value: equipment_count },
  ].filter(({ value }) => value != null && value !== "");

  return (
    <Card as="article" className={status === "new" ? "border-l-4 border-l-brand-600" : ""}>
      <div className="p-1 sm:p-2">
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h3 className="text-xl font-semibold leading-tight wrap-anywhere">{organisation || name}</h3>
            {organisation && <p className="mt-1 text-sm text-slate-700 wrap-anywhere">{name}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={TONE[status]}>{STATUS_LABEL[status]}</Badge>
            <Badge tone="neutral">{TYPE_LABEL[enquiry_type] ?? "Enquiry"}</Badge>
          </div>
        </header>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,15rem)]">
          <div className="min-w-0 self-start rounded-xl border border-brand-line bg-slate-50 p-4">
            <p className="text-sm font-semibold">Message</p>
            {message.trim() ? <p className="mt-1.5 whitespace-pre-wrap wrap-anywhere">{message}</p>
              : <p className="mt-1.5 text-sm text-slate-700">No message provided.</p>}
          </div>
          <dl className="grid min-w-0 grid-cols-2 content-start gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-2">
            <div className="col-span-full min-w-0">
              <dt className="text-slate-700">Email address</dt>
              <dd className="mt-0.5 wrap-anywhere">{email}</dd>
            </div>
            <div className="col-span-full sm:col-span-1 lg:col-span-full">
              <dt className="text-slate-700">Received</dt>
              <dd className="mt-0.5"><time dateTime={created_at}>{platformWhen(created_at)}</time></dd>
            </div>
            {details.map(({ label, value }) => (
              <div key={label} className="min-w-0">
                <dt className="text-slate-700">{label}</dt><dd className="mt-0.5 wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="mt-5 flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-brand-line pt-4">
          {href && <a className="btn btn-primary" href={href} aria-label={`Reply by email to ${name}`}>Reply by email</a>}
          <form action={setEnquiryStatusAction} className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto sm:flex-1">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="show" value={filter} />
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <label htmlFor={`status-${id}`} className="label">Update status<span className="sr-only"> for {name}</span></label>
              <select id={`status-${id}`} name="status" className="field" defaultValue="" required>
                <option value="" disabled>Choose a status</option>
                {ENQUIRY_STATUSES.filter(option => option !== status).map(option => (
                  <option key={option} value={option}>{STATUS_LABEL[option]}</option>
                ))}
              </select>
            </div>
            <SubmitButton className="btn btn-secondary" pendingText="Saving…">Save status</SubmitButton>
          </form>
        </div>
      </div>
    </Card>
  );
}

/** Everything sent through the public website's contact form, newest first. Platform staff only (the database checks the role again). */
export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<{ show?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const filter = parseFilter(sp.show);
  const { supabase } = await requirePlatform("view_customers");
  const { data, error } = await supabase.rpc("platform_list_website_enquiries", { p_limit: LIST_LIMIT });
  const all = (data ?? []) as Enquiry[];
  const rows = filter === "all" ? all : all.filter((e) => e.status === filter);
  const filters: EnquiryFilter[] = [...ENQUIRY_STATUSES, "all"];
  return (
    <>
      <PageHeader title="Website enquiries" intro="Review messages from the public website. Reply from your email app, then mark the enquiry as replied." />
      <Notice ok={sp.ok} error={sp.error} />
      {error ? (
        <Alert tone="danger" title="Could not load enquiries">
          <form method="get">
            <input type="hidden" name="show" value={filter} />
            <button type="submit" className="btn btn-secondary mt-2">Try loading enquiries again</button>
          </form>
        </Alert>
      ) : (
        <section aria-labelledby="inbox-heading" className="space-y-4">
          <nav aria-label="Filter enquiries" className="flex flex-wrap gap-2 rounded-2xl border border-brand-line bg-white p-3">
            {filters.map(status => {
              const selected = filter === status;
              const count = status === "all" ? all.length : all.filter(enquiry => enquiry.status === status).length;
              return (
                <Link key={status} href={inboxHref(status)} aria-current={selected ? "page" : undefined}
                  className={`btn ${selected ? "btn-primary" : "btn-secondary"}`}>
                  {FILTER_LABEL[status]}
                  <span className={`rounded-full px-2 text-sm tabular-nums ${selected ? "bg-white text-brand-900" : "bg-brand-50 text-brand-900"}`}>{count}</span>
                </Link>
              );
            })}
          </nav>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="inbox-heading" className="text-lg font-semibold">{FILTER_LABEL[filter]} enquiries</h2>
            <p className="text-sm text-slate-700">{all.length === LIST_LIMIT ? "Latest 300 enquiries across all statuses" : "Newest first"}</p>
          </div>
          {rows.length ? (
            <ul role="list" className="grid gap-3">
              {rows.map(enquiry => <li key={enquiry.id}><EnquiryCard enquiry={enquiry} filter={filter} /></li>)}
            </ul>
          ) : (
            <EmptyState title={EMPTY_TITLE[filter]}>
              {filter === "new" || filter === "all" ? "New website messages will appear here." : <Link href={inboxHref("all")} className="inline-flex min-h-11 items-center underline">View all enquiries</Link>}
            </EmptyState>
          )}
        </section>
      )}
    </>
  );
}
