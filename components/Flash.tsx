/** Success / error banner driven by ?ok= / ?error= after a button action. */
export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (!ok && !error) return null;
  return error
    ? <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 font-medium text-red-800">{error}</p>
    : <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 font-medium text-emerald-900">{ok}</p>;
}
