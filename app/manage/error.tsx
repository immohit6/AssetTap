"use client";
import { useEffect, useRef } from "react";
import { Alert, Button, LinkButton } from "@/components/ui";

/** A failure inside the manager area keeps the menu and the person's place; only the page content is replaced. */
export default function ManageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div className="max-w-xl space-y-3">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">This page couldn&apos;t load</h1>
      <Alert tone="danger">Nothing you did has been lost. Please try again. If it keeps happening, tell support{error.digest ? ` and quote ${error.digest}` : ""}.</Alert>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Try again</Button>
        <LinkButton href="/manage">Back to the live board</LinkButton>
      </div>
    </div>
  );
}
