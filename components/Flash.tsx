import { Alert } from "@/components/ui";
import { errorMessage, okMessage } from "@/lib/flash";

/** Success / error banner driven by `?ok=<code>` / `?error=<code>` after a button action. Only known codes show. */
export function Flash({ ok, error }: { ok?: string; error?: string }) {
  const bad = errorMessage(error);
  if (bad) return <Alert tone="danger" className="mb-4">{bad}</Alert>;
  const good = okMessage(ok);
  return good ? <Alert tone="success" className="mb-4">{good}</Alert> : null;
}
