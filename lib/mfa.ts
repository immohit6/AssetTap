/** Two-step sign-in decisions, kept free of Supabase so they can be tested. */

export type MfaStep = "ok" | "enrol" | "challenge";

/**
 * currentLevel: assurance of this session (aal1 password only, aal2 password plus authenticator code).
 * nextLevel: aal2 when the person has a confirmed authenticator, so a code is possible.
 * required: this person's role must use two-step sign-in (owners and administrators).
 */
export function mfaStep(input: { currentLevel: string | null | undefined; nextLevel: string | null | undefined; required: boolean }): MfaStep {
  if (input.currentLevel === "aal2") return "ok";
  if (input.nextLevel === "aal2") return "challenge";
  return input.required ? "enrol" : "ok";
}

/** Roles that must enrol. They are the ones who can change who has access. */
export const MFA_REQUIRED_PERMISSION = "manage_facilities";

export const CODE_PATTERN = /^\d{6}$/;
/** Authenticator apps show "123 456"; accept spaces and dashes. */
export function normaliseCode(raw: string): string { return raw.replace(/[\s-]/g, ""); }
