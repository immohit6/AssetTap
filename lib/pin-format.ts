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

/**
 * A badge (NFC card or fob) is identified by the number its reader reports: the card's serial number, as hex ("04:A1:B2:C3")
 * or digits. Separators and case do not matter. 6 to 20 characters covers 4-, 7- and 10-byte serial numbers and decimal readers.
 * Returns an upper-case string, or "" when it cannot be a badge number. It is not secret on its own: a PIN is always needed too.
 */
export const BADGE_REGEX = /^[0-9A-F]{6,20}$/;
export const normaliseBadge = (value: string): string => {
  const v = value.replace(/[\s:-]/g, "").toUpperCase();
  return BADGE_REGEX.test(v) ? v : "";
};
