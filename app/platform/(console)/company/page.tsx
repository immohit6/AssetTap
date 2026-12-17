import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card, Field, PageHeader } from "@/components/ui";
import { PUBLIC_FIELDS } from "@/lib/company-format";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { configuredSender } from "@/lib/notifications/sender";
import { saveCompanyAction, sendTestEmailAction } from "../platform-actions";

export const metadata: Metadata = { title: "Company details", robots: { index: false, follow: false } };

interface Profile {
  version: number; updated_at?: string | null; gst_registered: boolean; public_fields: string[];
  legal_name?: string | null; trading_name?: string | null; abn?: string | null; acn?: string | null;
  sales_email?: string | null; support_email?: string | null; privacy_email?: string | null; accounts_email?: string | null;
  phone?: string | null; phone_hours?: string | null; address_line?: string | null; address_suburb?: string | null; address_state?: string | null;
  address_postcode?: string | null; governing_law_state?: string | null; staff_email?: string | null; staff_name?: string | null; admin_email?: string | null; admin_name?: string | null; billing_email?: string | null; billing_name?: string | null; promo_email?: string | null; promo_name?: string | null;
}
const STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"];

/** The company's own details, in one place. The platform owner edits them; the website footer, contact page and the app's help links read them. */
export default async function CompanyPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_get_company_profile");
  if (error) return <Alert tone="danger">Could not load the company details. Please try again.</Alert>;
  const p = (data ?? { version: 0, gst_registered: false, public_fields: [] }) as Profile;
  const pub = new Set(p.public_fields ?? []);
  const canSend = configuredSender() !== null;
  const testButton = (stream: string) => (
    <div className="mt-3">
      <button type="submit" name="stream" value={stream} formAction={sendTestEmailAction} disabled={!canSend} className="btn btn-secondary">Send a test email to me</button>
      <p className="mt-1 text-sm text-slate-600">
        {canSend
          ? "Sends one email, to your own sign-in address only, from the address you last saved (save first if you just changed it). Needs a fresh authenticator code, and is limited to 10 an hour."
          : "Available once an email provider is connected. Nothing is sent until then."}
      </p>
    </div>
  );
  const show = (key: string) => (
    <label className="mt-2 flex min-h-11 items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" name={`public_${key}`} defaultChecked={pub.has(key)} className="h-5 w-5" /> Show on the public website
    </label>
  );
  const text = (name: keyof Profile, label: string, opts: { hint?: string; type?: string; maxLength?: number; autoComplete?: string; pubKey?: string } = {}) => (
    <div>
      <Field label={label} hint={opts.hint}>
        {(f) => <input {...f} name={name} type={opts.type ?? "text"} defaultValue={(p[name] as string | null | undefined) ?? ""} maxLength={opts.maxLength ?? 120} autoComplete="off" className="field" />}
      </Field>
      {opts.pubKey && show(opts.pubKey)}
    </div>
  );
  return (
    <>
      <PageHeader title="Company details"
        intro="Your business details, in one place. Change them here and the website footer, contact page and the app's help links follow within about a minute. Only the details you tick “Show on the public website” are ever shown to visitors." />
      <Notice ok={sp.ok} error={sp.error} />
      <Alert tone="info" className="mb-4">
        Saving needs a fresh authenticator code, and every change is recorded in the audit history. Leave a box empty to remove that detail.
        {p.version > 0 ? ` Saved ${p.version} time${p.version === 1 ? "" : "s"}, last on ${platformWhen(p.updated_at)}.` : " Nothing has been saved yet."}
      </Alert>
      <form action={saveCompanyAction} className="grid gap-5">
        <Card title="Who you are">
          <div className="grid gap-4 sm:grid-cols-2">
            {text("legal_name", "Legal name", { hint: "As registered, for example Asset Tap Pty Ltd.", pubKey: "legal_name" })}
            {text("trading_name", "Trading name", { hint: "If different, for example Asset Tap.", pubKey: "trading_name" })}
            {text("abn", "ABN", { hint: "11 digits. It is checked as you save.", maxLength: 14, pubKey: "abn" })}
            {text("acn", "ACN", { hint: "Companies only. 9 digits.", maxLength: 11, pubKey: "acn" })}
          </div>
          <label className="mt-4 flex min-h-11 items-center gap-2 text-base">
            <input type="checkbox" name="gst_registered" defaultChecked={p.gst_registered} className="h-5 w-5" /> Registered for GST
          </label>
          {show("gst_registered")}
          <div className="mt-4 max-w-xs">
            <label htmlFor="governing_law_state" className="label">Governing law (state)</label>
            <select id="governing_law_state" name="governing_law_state" defaultValue={p.governing_law_state ?? ""} className="field">
              <option value="">Not set</option>
              {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            {show("governing_law_state")}
          </div>
        </Card>
        <Card title="Email addresses">
          <div className="grid gap-4 sm:grid-cols-2">
            {text("sales_email", "Sales and general email", { hint: "The website's Contact button uses this. It can be changed but not removed.", type: "email", maxLength: 254, pubKey: "sales_email" })}
            {text("support_email", "Support email", { hint: "Shown to customers who need help. Falls back to the sales email.", type: "email", maxLength: 254, pubKey: "support_email" })}
            {text("privacy_email", "Privacy email", { hint: "For privacy requests. Falls back to the sales email.", type: "email", maxLength: 254, pubKey: "privacy_email" })}
            <div>{text("accounts_email", "Accounts email", { hint: "For invoices and billing. Private: it can never be shown publicly.", type: "email", maxLength: 254 })}</div>
          </div>
        </Card>
        <Card title="Emails Asset Tap sends: where they come from">
          <Alert tone="info" className="mb-4">
            Enter these once your email provider is set up. Each address must be on the domain the provider has verified. They are private and never shown on the website.
            Never put a password or key here.
          </Alert>
          <div className="grid gap-6">
            <fieldset>
              <legend className="text-lg font-semibold">Staff emails</legend>
              <p className="mb-3 text-sm text-slate-600">Alerts to staff: overdue equipment, handover, tasks, inspections and faults. If you leave this empty, the admin address is used.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {text("staff_email", "Send staff emails from", { hint: "For example alerts@assettap.com.au.", type: "email", maxLength: 254 })}
                {text("staff_name", "Sender name", { hint: "For example Asset Tap alerts.", maxLength: 80 })}
              </div>
              {testButton("staff")}
            </fieldset>
            <fieldset>
              <legend className="text-lg font-semibold">Admin emails</legend>
              <p className="mb-3 text-sm text-slate-600">Emails to managers and account owners: plan and billing notices, invitations, security notices and win-back messages.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {text("admin_email", "Send admin emails from", { hint: "For example no-reply@assettap.com.au.", type: "email", maxLength: 254 })}
                {text("admin_name", "Sender name", { hint: "For example Asset Tap.", maxLength: 80 })}
              </div>
              {testButton("admin")}
            </fieldset>
            <fieldset>
              <legend className="text-lg font-semibold">Billing emails</legend>
              <p className="mb-3 text-sm text-slate-600">
                Invoices, receipts and payment notices. Uses the admin address until you enter one here. Replies go to your accounts email if you set one under Contact details, otherwise to support.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                {text("billing_email", "Send billing emails from", { hint: "For example billing@assettap.com.au.", type: "email", maxLength: 254 })}
                {text("billing_name", "Sender name", { hint: "For example Asset Tap billing.", maxLength: 80 })}
              </div>
              {testButton("billing")}
            </fieldset>
            <fieldset>
              <legend className="text-lg font-semibold">Promotional emails</legend>
              <p className="mb-3 text-sm text-slate-600">
                Marketing only: news, offers and tips. These are never sent from the other addresses. Australian law needs the person’s consent, a clear sender and a working unsubscribe link.
                A separate address keeps your alerts out of the spam folder if a campaign is marked as junk.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                {text("promo_email", "Send promotional emails from", { hint: "For example hello@news.assettap.com.au.", type: "email", maxLength: 254 })}
                {text("promo_name", "Sender name", { hint: "For example Asset Tap news.", maxLength: 80 })}
              </div>
              {testButton("promotion")}
            </fieldset>
          </div>
          <p className="mt-4 text-sm text-slate-600">
            Sign-in emails (confirm your account, reset your password) are sent by Supabase, so that address has to be entered once in the Supabase dashboard under Authentication, Emails, SMTP Settings.
            See docs/EMAIL_SETUP.md.
          </p>
        </Card>
        <Card title="Phone">
          <div className="grid gap-4 sm:grid-cols-2">
            {text("phone", "Phone number", { hint: "For example 03 9000 0000, 0400 000 000 or 1300 000 000.", type: "tel", maxLength: 30, pubKey: "phone" })}
            {text("phone_hours", "When you answer", { hint: "For example Mon to Fri, 9am to 5pm AEST.", maxLength: 80, pubKey: "phone_hours" })}
          </div>
        </Card>
        <Card title="Address">
          <Alert tone="warning" className="mb-4">Only show an address on the website if it is a business address you are happy for anyone to see. It is off unless you tick it.</Alert>
          <div className="grid gap-4 sm:grid-cols-2">
            {text("address_line", "Street address", { maxLength: 100 })}
            {text("address_suburb", "Suburb", { maxLength: 60 })}
            <div>
              <label htmlFor="address_state" className="label">State</label>
              <select id="address_state" name="address_state" defaultValue={p.address_state ?? ""} className="field">
                <option value="">Not set</option>
                {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {text("address_postcode", "Postcode", { maxLength: 4 })}
          </div>
          {show("address")}
        </Card>
        <Card title="Where each detail appears">
          <ul className="list-disc space-y-1 pl-6 text-sm text-slate-700">
            <li>Email: the website’s Contact button, Contact page, Help, Security and Legal pages, and the app’s payment page help link.</li>
            <li>Phone and hours: the Contact page and the website footer.</li>
            <li>Legal name, ABN and ACN: the footer on every website page and the Legal page.</li>
            <li>Address and governing law: the Contact page and the Terms and Privacy pages.</li>
            <li>Privacy email: the Privacy section of the Legal page.</li>
            <li>Staff, admin and promotional sending addresses: the “from” of every email Asset Tap sends itself, once the email provider is connected. Never shown publicly.</li>
          </ul>
          <p className="mt-2 text-sm text-slate-600">Details you do not tick “Show on the public website” are used only inside the app.</p>
          <p className="mt-1 text-sm text-slate-600">Fields that can be shown: {PUBLIC_FIELDS.map((f) => f.label).join(", ")}.</p>
        </Card>
        <div><SubmitButton pendingText="Saving…" className="btn btn-primary min-h-12">Save company details</SubmitButton></div>
      </form>
    </>
  );
}
