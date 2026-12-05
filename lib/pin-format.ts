/** Client-safe sign-in format rules (no secrets, no node APIs). */
export const PIN_REGEX = /^\d{6}$/;

/** Employee IDs identify people. Matched case-insensitively, so they are lower-cased. Not secret. */
export const EMPLOYEE_REF_REGEX = /^[a-z0-9][a-z0-9._/#-]{0,39}$/;
export const normaliseEmployeeRef = (value: string): string => {
  const v = value.trim().toLowerCase();
  return EMPLOYEE_REF_REGEX.test(v) ? v : "";
};

/** Setup codes are typed from a printout: upper case, no spaces or dashes. */
export const normaliseSetupCode = (value: string) => value.replace(/[\s-]/g, "").toUpperCase();

export const SETUP_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const SETUP_CODE_LENGTH = 8;
export const SETUP_CODE_REGEX = /^[A-HJKMNP-Z2-9]{8}$/;
