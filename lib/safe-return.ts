import { boardStatuses } from "@/lib/validators";

const PATH = /^\/manage(\/[A-Za-z0-9_\-/]*)?$/;

/**
 * Only same-site /manage paths are valid return targets (no open redirects).
 * One optional query is kept so a filtered list stays filtered after an action: `?status=<a known equipment status>` and nothing else.
 */
export function safeManageReturn(value: FormDataEntryValue | null, fallback: string): string {
  const v = typeof value === "string" ? value : "";
  const q = v.indexOf("?");
  const path = q === -1 ? v : v.slice(0, q);
  if (!PATH.test(path)) return fallback;
  if (q === -1) return path;
  const m = /^status=([a-z_]+)$/.exec(v.slice(q + 1));
  return m && (boardStatuses as readonly string[]).includes(m[1]!) ? `${path}?status=${m[1]}` : path;
}

/** Adds one query parameter to a path that may already carry a query. The value must already be safe for a URL. */
export function withQueryParam(path: string, key: string, value: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}${key}=${value}`;
}
