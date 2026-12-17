/** One independent piece of the daily job. */
export interface Step<T = unknown> { name: string; run: () => Promise<T> }
export interface StepResult { name: string; ok: boolean; ms: number; value?: unknown; error?: string }

/** Short, secret-free error text (long token-like strings removed). */
const brief = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).replace(/[A-Za-z0-9_\-+/=]{24,}/g, "[removed]").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);

/**
 * Runs the steps one after another, in the order given, but a step that fails or hangs past `timeoutMs` never stops the others:
 * a broken e-mail step must not stop overdue alerts being queued, and a failing purge must not stop price changes going live.
 * Every step reports ok/failed and how long it took, so the owner can see exactly which part of the day's run went wrong.
 */
export async function runSteps(steps: Step[], opts: { timeoutMs?: number; now?: () => number } = {}): Promise<StepResult[]> {
  const now = opts.now ?? Date.now;
  const results: StepResult[] = [];
  for (const s of steps) {
    const t0 = now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        s.run(),
        new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`timed out after ${opts.timeoutMs ?? 60_000} ms`)), opts.timeoutMs ?? 60_000); }),
      ]);
      results.push({ name: s.name, ok: true, ms: now() - t0, value });
    } catch (e) {
      results.push({ name: s.name, ok: false, ms: now() - t0, error: brief(e) });
    } finally { if (timer) clearTimeout(timer); }
  }
  return results;
}
