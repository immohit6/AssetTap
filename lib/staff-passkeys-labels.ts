/** Why a passkey stopped working, in plain English. Must cover every value of staff_passkeys.revoked_reason (a test checks this). */
export const PASSKEY_REVOKED_REASONS = ["staff", "manager", "departed", "pin_reset", "erased", "counter_anomaly"] as const;
export type PasskeyRevokedReason = (typeof PASSKEY_REVOKED_REASONS)[number];

export const PASSKEY_REVOKED_LABEL: Record<PasskeyRevokedReason, string> = {
  staff: "Removed by the staff member",
  manager: "Switched off by a manager",
  departed: "Switched off when they left",
  pin_reset: "Switched off when their PIN was reset",
  erased: "Switched off when their details were removed",
  counter_anomaly: "Switched off for safety (it may have been copied)",
};
