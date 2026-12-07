import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { resetWordingAction, saveWordingAction } from "./actions";

export const metadata: Metadata = { title: "E-mail wording", robots: { index: false, follow: false } };

const KINDS = [
  { kind: "overdue_manager", name: "Overdue item", when: "First alert to managers when an item is not back on time.", subject: "Overdue: {asset}", intro: "{asset} at {facility} was due back at {when} and is now {duration} overdue." },
  { kind: "overdue_owner", name: "Still overdue (to owners)", when: "Sent to owners when the first alert was not acted on.", subject: "Still not returned: {asset}", intro: "{asset} at {facility} was due back at {when} and is now {duration} overdue. It has not been returned since the first alert, so this reminder is going to the owners." },
  { kind: "fault", name: "Fault reported", when: "Sent when staff report a fault.", subject: "Fault reported: {asset}", intro: "A fault was reported on {asset} at {facility} ({when})." },
  { kind: "maintenance_due", name: "Inspection due", when: "Sent when an inspection has come due.", subject: "Inspection due: {asset}", intro: "An inspection for {asset} at {facility} was due at {when}." },
  { kind: "missing_auto", name: "Marked missing", when: "Sent when an item is marked missing automatically.", subject: "Marked missing: {asset}", intro: "{asset} at {facility} was due back at {when} and had still not been returned {duration} later, so AssetTap marked it missing." },
] as const;

/** The owner's wording for five alert e-mails. Everything else in an e-mail (the one link, the footer, the facts) is added by AssetTap. */
export default async function EmailWordingPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_notification_templates");
  if (error) return <Alert tone="danger">Could not load the e-mail wording. Please try again.</Alert>;
  const saved = (data ?? {}) as Record<string, { subject: string; intro: string }>;
  return (
    <>
      <PageHeader title="E-mail wording" intro="Change what five alert e-mails say. You can use {asset}, {facility}, {when} and {duration}; AssetTap fills them in. Web links cannot be typed in: every e-mail gets the one real link and the usual footer automatically. Every change needs a fresh authenticator code and is logged." />
      <Notice ok={sp.ok} error={sp.error} />
      <div className="mt-4 grid gap-6">
        {KINDS.map((k) => {
          const o = saved[k.kind];
          return (
            <Card key={k.kind} title={k.name}>
              <p className="text-sm text-slate-700">{k.when} {o ? <Badge tone="info">Custom wording</Badge> : <Badge tone="neutral">Built-in wording</Badge>}</p>
              <form action={saveWordingAction} className="mt-3 grid max-w-2xl gap-3">
                <input type="hidden" name="kind" value={k.kind} />
                <div><label className="label" htmlFor={`s-${k.kind}`}>Subject</label><input id={`s-${k.kind}`} name="subject" required minLength={3} maxLength={120} defaultValue={o?.subject ?? k.subject} className="field" /></div>
                <div><label className="label" htmlFor={`i-${k.kind}`}>Opening text</label><textarea id={`i-${k.kind}`} name="intro" required minLength={10} maxLength={600} rows={4} defaultValue={o?.intro ?? k.intro} className="field" /></div>
                <div><label className="label" htmlFor={`r-${k.kind}`}>Reason</label><input id={`r-${k.kind}`} name="reason" required minLength={5} maxLength={300} className="field" /></div>
                <SubmitButton pendingText="Saving…">Save the wording</SubmitButton>
              </form>
              {o && (
                <form action={resetWordingAction} className="mt-4 grid max-w-2xl gap-2">
                  <input type="hidden" name="kind" value={k.kind} />
                  <label className="label" htmlFor={`rr-${k.kind}`}>Reason to go back to the built-in wording</label>
                  <input id={`rr-${k.kind}`} name="reason" required minLength={5} maxLength={300} className="field" />
                  <SubmitButton pendingText="Saving…">Go back to the built-in wording</SubmitButton>
                </form>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
