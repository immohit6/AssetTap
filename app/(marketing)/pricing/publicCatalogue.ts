import { parsePublicCatalogue, smallestPlanFor, type PublicCatalogue } from "@/lib/billing/public-catalogue";
import type { Interval, PlanKey } from "@/lib/billing/plans";

export { parsePublicCatalogue, type PublicCatalogue };

export function findEquipmentPlan(plans: PublicCatalogue["plans"], count: number) {
  return Number.isSafeInteger(count) && count > 0 ? smallestPlanFor(plans, count) ?? undefined : undefined;
}

// Never follow a URL supplied by the API. Only validated plan keys and intervals
// are hints for the existing same-origin signup route.
export function signupHref(key: PlanKey, interval: Interval): string {
  return "/signup?" + new URLSearchParams({ plan: key, interval }).toString();
}

export async function requestPublicCatalogue(signal?: AbortSignal): Promise<PublicCatalogue | null> {
  try {
    const response = await fetch("/api/plans", {
      cache: "no-store", credentials: "omit", signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return parsePublicCatalogue(await response.json());
  } catch {
    return null;
  }
}
