"use client";
import { BrandWordmark } from "@/components/BrandWordmark";
import "./globals.css";

/** Last-resort page when the root layout itself fails. Has to supply its own <html> and <body>. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-AU">
      <body className="min-h-screen font-sans">
        <main id="main" className="mx-auto max-w-md px-4 py-16 text-center">
          <BrandWordmark className="mb-5" />
          <h1 className="text-2xl font-bold">Something went wrong</h1>
          <p className="mt-3 text-slate-700">Asset Tap couldn&apos;t load. Please try again in a moment.</p>
          {error.digest && <p className="mt-2 text-sm text-slate-600">Reference: {error.digest}</p>}
          <button type="button" className="btn btn-primary mt-6" onClick={reset}>Try again</button>
        </main>
      </body>
    </html>
  );
}
