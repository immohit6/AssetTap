"use client";

import { BrandWordmark } from "@/components/BrandWordmark";
import { Alert } from "@/components/ui";

export default function Error({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-10">
      <BrandWordmark />
      <h1 className="text-2xl font-bold">We couldn’t load your order</h1>
      <Alert tone="warning">Try loading this page again to review your subscription.</Alert>
      <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
    </main>
  );
}
