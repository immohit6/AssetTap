/**
 * How long a staff screen waits for the server before saying there is no signal. A collect or return must finish within ten seconds, so a
 * request still open after this is treated as lost: the person sees a clear message and can tap again. The retry carries the same
 * idempotency key, so if the first request did reach the server it is never counted twice.
 */
export const STAFF_REQUEST_TIMEOUT_MS = 12_000;

export class RequestTimeout extends Error {
  constructor() { super("The request took too long"); this.name = "RequestTimeout"; }
}

/** Resolves with the request's answer, or rejects with RequestTimeout once `ms` pass (the request itself may still finish later; callers ignore it). */
export function withTimeout<T>(request: Promise<T>, ms: number = STAFF_REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new RequestTimeout()), ms); });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

/** The words a staff member sees when a request to save something did not come back. Tells them what to do, and that a retry is safe. */
export const NO_SIGNAL_RETRY = "No connection. Move to where you have signal, then tap the button again to retry. It won't be counted twice.";
