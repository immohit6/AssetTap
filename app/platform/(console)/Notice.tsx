import { Alert } from "@/components/ui";

/** Shows the result of an operator action. Text is plain (React escapes it) and capped. */
export function Notice({ ok, error }: { ok?: string; error?: string }) {
  if (error) return <Alert tone="danger" className="mb-4">{error.slice(0, 300)}</Alert>;
  if (ok) return <Alert tone="success" className="mb-4">{ok.slice(0, 300)}</Alert>;
  return null;
}
