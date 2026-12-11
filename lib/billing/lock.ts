import "server-only";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/**
 * Runs `fn` while holding this customer's billing lock, so two tabs, or a plan change racing a checkout, cannot both act on the same
 * customer while an outside payment call is in flight. Returns { busy: true } when someone else holds it (the caller says so plainly; it
 * never retries by itself). The lock expires on its own after `seconds`, so a crashed server cannot block a customer for long.
 */
export async function withBillingLock<T>(orgId: string, fn: () => Promise<T>, seconds = 90): Promise<{ busy: false; value: T } | { busy: true }> {
  const admin = adminClient();
  const { data: token, error } = await admin.rpc("billing_lock_acquire", { p_org: orgId, p_seconds: seconds });
  if (error || typeof token !== "string") {
    if (error) logServerError("billing_lock_acquire_failed", error);
    return { busy: true };   // when the lock cannot be checked, do not charge: failing closed is the safe side
  }
  try {
    return { busy: false, value: await fn() };
  } finally {
    const { error: releaseError } = await admin.rpc("billing_lock_release", { p_org: orgId, p_token: token });
    if (releaseError) logServerError("billing_lock_release_failed", releaseError);   // it will expire by itself
  }
}
