import type { Metadata } from "next";
import Link from "next/link";
import { LegalBlocks } from "@/components/LegalBlocks";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { parseLegal } from "@/lib/legal-blocks";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { publishLegalAction, saveLegalDraftAction } from "../platform-actions";

export const metadata: Metadata = { title: "Terms and Privacy", robots: { index: false, follow: false } };

interface Legal { draft: { body: string; updated_at: string } | null; versions: { version: string; effective_from: string; published_at: string; has_text: boolean; requires_acceptance: boolean }[] }
const TITLE = { terms: "Terms of service", privacy: "Privacy policy" } as const;

/** Paste the final Terms or Privacy text, preview it, then publish it as a named, dated version. Published text can never be changed. */
export default async function LegalPage({ searchParams }: { searchParams: Promise<{ doc?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const doc = sp.doc === "privacy" ? "privacy" : "terms";
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_get_legal", { p_doc: doc });
  if (error) return <Alert tone="danger">Could not load this document. Please try again.</Alert>;
  const legal = (data ?? { draft: null, versions: [] }) as Legal;
  const draft = legal.draft?.body ?? "";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  return (
    <>
      <PageHeader title="Terms and Privacy"
        intro="Paste your final text, check the preview, then publish it. Once published it shows on the website and in the app, and it can never be edited or deleted. To change it later, publish a new version." />
      <Notice ok={sp.ok} error={sp.error} />
      <nav aria-label="Document" className="mb-4 flex flex-wrap gap-2">
        {(["terms", "privacy"] as const).map((d) => (
          <Link key={d} href={`/platform/legal?doc=${d}`} aria-current={doc === d ? "page" : undefined}
            className={`btn min-h-11 ${doc === d ? "btn-primary" : "border border-slate-300 bg-white text-slate-800"}`}>{TITLE[d]}</Link>
        ))}
      </nav>
      <div className="grid gap-5">
        <Card title={`${TITLE[doc]}: draft`}>
          <p className="mb-3 text-sm text-slate-700">
            Use <code>#</code>, <code>##</code> and <code>###</code> for headings, <code>-</code> for bullet points, <code>1.</code> for numbered points,
            <code> **bold**</code>, <code>*italic*</code> and <code>[link text](https://…)</code>. Anything else, including HTML, shows as plain text.
          </p>
          <form action={saveLegalDraftAction} className="grid gap-3">
            <input type="hidden" name="doc" value={doc} />
            <label htmlFor="body" className="label">Text</label>
            <textarea id="body" name="body" defaultValue={draft} rows={22} maxLength={200000} className="field font-mono text-sm" spellCheck />
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton pendingText="Saving…" className="btn btn-primary min-h-12">Save draft</SubmitButton>
              {legal.draft && <span className="text-sm text-slate-600">Last saved {platformWhen(legal.draft.updated_at)}</span>}
            </div>
          </form>
        </Card>
        {draft.trim() && (
          <Card title="Preview of the saved draft">
            <article className="space-y-4 leading-7 text-slate-800 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-bold">
              <LegalBlocks blocks={parseLegal(draft)} />
            </article>
          </Card>
        )}
        <Card title="Publish the saved draft">
          {!legal.draft || legal.draft.body.length < 200 ? (
            <p className="text-slate-700">Save at least 200 characters of text first.</p>
          ) : (
            <form action={publishLegalAction} className="grid gap-4">
              <input type="hidden" name="doc" value={doc} />
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="version" className="label">Version name</label>
                  <input id="version" name="version" required maxLength={40} defaultValue={today} placeholder="For example 2027-01" pattern="[A-Za-z0-9._ \-]{1,40}" title="Letters, numbers, dots and dashes" className="field" autoComplete="off" />
                  <p className="mt-1 text-sm text-slate-600">Pre-filled with today\u2019s date. Letters, numbers, dots and dashes (spaces become dashes). Each name can be used once.</p>
                </div>
                <div>
                  <label htmlFor="date" className="label">Effective from</label>
                  <input id="date" name="date" type="date" required defaultValue={today} min={today} className="field" />
                  <p className="mt-1 text-sm text-slate-600">Today means straight away. A later date keeps the current text until then.</p>
                </div>
              </div>
              <fieldset>
                <legend className="label">Do customers have to accept it?</legend>
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="requires" value="no" defaultChecked className="h-5 w-5" /> No, just show it on the website and in the app</label>
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="requires" value="yes" className="h-5 w-5" /> Yes, make customers accept it before they can continue</label>
                <p className="mt-1 text-sm text-slate-600">
                  “Yes” needs a tick-box on the checkout screen, which is still being built. Leave it on “No” until that is live, or sign-up will be refused with no way to accept.
                </p>
              </fieldset>
              <label className="flex min-h-11 items-start gap-2">
                <input type="checkbox" name="confirm" value="yes" required className="mt-1 h-5 w-5" />
                <span>I have read the preview, and I understand a published version can never be edited or deleted.</span>
              </label>
              <div><SubmitButton pendingText="Publishing…" className="btn btn-primary min-h-12">Publish {TITLE[doc]}</SubmitButton></div>
            </form>
          )}
        </Card>
        <Card title="Published versions">
          {legal.versions.length === 0 ? <p className="text-slate-700">Nothing published yet. The public pages show the existing draft wording.</p> : (
            <ul className="divide-y divide-slate-200">
              {legal.versions.map((v) => (
                <li key={v.version} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                  <strong>{v.version}</strong>
                  <span className="text-sm text-slate-700">effective {platformWhen(v.effective_from)}</span>
                  {v.has_text ? <Badge tone={v.requires_acceptance ? "warning" : "neutral"}>{v.requires_acceptance ? "Acceptance required" : "Display only"}</Badge> : <Badge tone="neutral">Recorded before this page existed</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
