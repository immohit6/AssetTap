import type { Sender } from "./drain";

/**
 * The e-mail provider in use, or null when none is connected. None is connected yet (M7.1 adds a real one), so the job
 * route queues alerts but sends nothing. Keeping this one function is the only place a provider needs to be wired in.
 */
export function configuredSender(): Sender | null {
  return null;
}
