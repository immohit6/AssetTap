import type { SupabaseClient } from "@supabase/supabase-js";

/** The plan-gated features a manager screen can ask about (the keys are in the features catalogue, migration 20270108000100). */
export type FeatureKey = "recurring_tasks" | "quarantine" | "service_calibration" | "operations_report" | "all_facilities_report";

/**
 * Which of these features does the facility have right now (its plan, or an owner's temporary grant)? The database decides and
 * enforces it again on every action; this only lets the page show an "upgrade" screen instead of a form that would be refused.
 * If the answer cannot be read, the page stays open and the database refusal explains itself.
 */
export async function featureAccess<K extends FeatureKey>(supabase: SupabaseClient, facilityId: string, keys: readonly K[]): Promise<Record<K, boolean>> {
  const answers = await Promise.all(keys.map(async (k) => {
    const { data, error } = await supabase.rpc("facility_has_feature", { p_facility: facilityId, p_feature: k });
    return [k, error ? true : data === true] as const;
  }));
  return Object.fromEntries(answers) as Record<K, boolean>;
}
