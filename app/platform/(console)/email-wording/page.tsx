import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { EDITABLE_KINDS, renderOverride } from "@/lib/notifications/templates";
import { SAMPLE_PAYLOADS } from "@/lib/notifications/wording";
import { previewWordingAction, resetWordingAction, saveWordingAction } from "./actions";

export const metadata: Metadata = { title: "E-mail wording", robots: { index: false, follow: false } };

const KINDS = [
  { kind: "overdue_manager", name: "Overdue item", when: "First alert to managers when an item is not back on time.", subject: "Overdue: {asset}", intro: "{asset} at {facility} was due back at {when} and is now {duration} overdue." },
  { kind: "overdue_owner", name: "Still overdue (to owners)", when: "Sent to owners when the first alert was not acted on.", subject: "Still not returned: {asset}", intro: "{asset} at {facility} was due back at {when} and is now {duration} overdue. It has not been returned since the first alert, so this reminder is going to the owners." },
  { kind: "fault", name: "Fault reported", when: "Sent when staff report a fault.", subject: "Fault reported: {asset}", intro: "A fault was reported on {asset} at {facility} ({when})." },
  { kind: "maintenance_due", name: "Inspection due", when: "Sent when an inspection has come due.", subject: "Inspection due: {asset}", intro: "An inspection for {asset} at {facility} was due at {when}." },
  { kind: "missing_auto", name: "Marked missing", when: "Sent when an item is marked missing automatically.", subject: "Marked missing: {asset}", intro: "{asset} at {facility} was due back at {when} and had still not been returned {duration} later, so Asset Tap marked it missing." },
  { kind: "task_reminder", name: "Task due soon", when: "Sent to managers when a recurring task is close to due and nobody has started it.", subject: "Task due soon, not started: {task}", intro: "{task} at {facility} is due at {when} and nobody has started it yet." },
  { kind: "task_missed", name: "Task missed", when: "Sent when a recurring task was not done by its due time.", subject: "Task missed: {task}", intro: "{task} at {facility} was due at {when} and has not been done ({duration} ago)." },
  { kind: "task_escalation", name: "Task still not done (to owners)", when: "Sent to owners when a missed task is still not done after the escalation time.", subject: "Task still not done: {task}", intro: "{task} at {facility} was due at {when} and is still not done after {duration}." },
  { kind: "asset_quarantined", name: "Item put in quarantine", when: "Sent for major and safety quarantines. Safety quarantines always go to managers.", subject: "Quarantine: {asset}", intro: "{asset} at {facility} was put in quarantine at {when}. It cannot be collected until a manager approves its return to service." },
  { kind: "warranty_expiry", name: "Warranty ending soon", when: "Sent 30 days before an item's warranty ends. Nothing changes for the item.", subject: "Warranty ending soon: {asset}", intro: "The warranty for {asset} at {facility} ends on {when} (in {duration}). Nothing changes for the item." },
] as const;

/** The owner's wording for ten alert e-mails. Everything else in an e-mail (the one link, the footer, the facts) is added by AssetTap. */
export default async function EmailWordingPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; preview?: string; ps?: string; pi?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_notification_templates");
  if (error) return <Alert tone="danger">Could not load the e-mail wording. Please try again.</Alert>;
  const saved = (data ?? {}) as Record<string, { subject: string; intro: string }>;
  const previewKind = (EDITABLE_KINDS as readonly string[]).includes(sp.preview ?? "") ? sp.preview! : null;
  const preview = previewKind && sp.ps && sp.pi
    ? renderOverride({ id: "preview", kind: previewKind as (typeof EDITABLE_KINDS)[number], recipient_email: "manager@example.test", attempts: 0, payload: SAMPLE_PAYLOADS[previewKind] ?? {} }, "https://app.example", { subject: sp.ps, intro: sp.pi })
    : null;
  return (
    <>
      <PageHeader title="E-mail wording" intro="Change what ten alert e-mails say. You can use {asset}, {facility}, {when}, {duration} and {task}; Asset Tap fills them in. Web links cannot be typed in: every e-mail gets the one real link and the usual footer automatically. Every change needs a fresh authenticator code and is logged." />
      <Notice ok={sp.ok} error={sp.error} />
      {preview && (
        <Card title="Preview (example facts, nothing is sent or saved)" className="mt-4">
          <div id="preview" role="region" aria-label="E-mail preview" className="rounded border border-slate-200 bg-slate-50 p-3 text-sm">
            <p><strong>Subject:</strong> {preview.subject}</p>
            <pre className="mt-2 whitespace-pre-wrap font-sans">{preview.text}</pre>
          </div>
        </Card>
      )}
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
                <div className="flex flex-wrap gap-3">
                  <SubmitButton pendingText="Saving…">Save the wording</SubmitButton>
                  <button type="submit" formAction={previewWordingAction} formNoValidate className="btn btn-secondary">Preview without saving</button>
                </div>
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
