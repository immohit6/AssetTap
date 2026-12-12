"use client";

import { Alert, Button, LinkButton } from "@/components/ui";

export default function ConsoleError({ reset }: { reset: () => void }) {
  return (
    <div className="card max-w-xl space-y-4">
      <h1 className="text-2xl font-bold text-brand-900">This page couldn&apos;t load</h1>
      <Alert tone="danger">Please try again, or return to Customers.</Alert>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Try again</Button>
        <LinkButton href="/platform/customers">Back to Customers</LinkButton>
      </div>
    </div>
  );
}
