"use client";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { BrandWordmark } from "@/components/BrandWordmark";

/** Shown when a page fails unexpectedly. Never shows technical details; the server log has them. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-16 text-center">
      <BrandWordmark className="mb-5" />
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">Something went wrong</h1>
      <p className="mt-3 text-slate-700">That page couldn&apos;t load. Nothing you did has been lost or counted twice. Please try again.</p>
      {error.digest && <p className="mt-2 text-sm text-slate-600">Reference: {error.digest}</p>}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
        <Link href="/" className="btn btn-secondary">Go to the home page</Link>
      </div>
    </main>
  );
}
