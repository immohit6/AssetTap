import Link from "next/link";
import { compiler } from "markdown-to-jsx";
import { BrandWordmark } from "@/components/BrandWordmark";
import { LegalBlocks } from "@/components/LegalBlocks";
import type { Block } from "@/lib/legal-blocks";

export interface PublishedText { version: string; effective_from: string; blocks: Block[] }

/** `published` is the text the owner published in the owner portal; without it the draft wording from the repository is shown, marked as a draft. */
export function LegalDocument({ source, current, published }: { source: string; current: "privacy" | "terms"; published?: PublishedText | null }) {
  return (
    <div className="public-account min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="brand-masthead">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-x-6 px-5 py-2 sm:px-8">
          <BrandWordmark href="/" />
          <nav aria-label="Legal" className="flex flex-wrap gap-x-5 text-sm">
            <Link href="/privacy" aria-current={current === "privacy" ? "page" : undefined} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline aria-[current=page]:underline">Privacy policy</Link>
            <Link href="/terms" aria-current={current === "terms" ? "page" : undefined} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline aria-[current=page]:underline">Terms of service</Link>
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="reading-page mx-auto max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
        {published ? (
          <p className="mb-6 text-sm text-slate-600">
            Version {published.version}, effective {new Date(published.effective_from).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "long", year: "numeric" })}.
          </p>
        ) : (
          <p role="note" className="mb-6 rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <strong>Draft for review.</strong> Final approval and an effective date are pending.
          </p>
        )}
        <article className="space-y-4 leading-7 text-slate-800 [&_h1]:mb-5 [&_h1]:font-bold [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:leading-snug [&_h2]:font-bold [&_h2]:text-brand-900 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:ps-6 [&_a]:font-semibold [&_a]:text-brand-700 [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:rounded-xl [&_blockquote]:border [&_blockquote]:border-brand-line [&_blockquote]:bg-brand-50 [&_blockquote]:p-4 sm:[&_blockquote]:p-5">
          {published ? <LegalBlocks blocks={published.blocks} /> : compiler(source, { disableParsingRawHTML: true, wrapper: null })}
        </article>
      </main>
    </div>
  );
}
