/** Server-side error logging. Never pass PINs, hashes, tokens or request bodies in here. */
export function logServerError(event: string, err: unknown): void {
  const e = err as { code?: unknown; message?: unknown; name?: unknown } | null;
  console.error(JSON.stringify({
    level: "error", event,
    code: typeof e?.code === "string" ? e.code : undefined,
    name: typeof e?.name === "string" ? e.name : undefined,
    message: typeof e?.message === "string" ? e.message.slice(0, 300) : undefined,
  }));
}
