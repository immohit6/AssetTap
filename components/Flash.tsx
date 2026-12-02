import { errorMessage, okMessage } from "@/lib/flash";

/** Success / error banner driven by `?ok=<code>` / `?error=<code>` after a button action. Only known codes show. */
export function Flash({ ok, error }: { ok?: string; error?: string }) {
  const bad = errorMessage(error);
  if (bad) return <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 font-medium text-red-800">{bad}</p>;
  const good = okMessage(ok);
  return good ? <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 font-medium text-emerald-900">{good}</p> : null;
}
