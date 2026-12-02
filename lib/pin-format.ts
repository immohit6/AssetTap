/** Client-safe PIN format rules (no secrets, no node APIs). */
export const PIN_REGEX = /^\d{6}$/;

/** What staff type to sign in: a 6-digit PIN or an Employee ID. Matched case-insensitively, so it is lower-cased. */
export const CREDENTIAL_REGEX = /^[a-z0-9][a-z0-9._/#-]{0,39}$/;
export const normaliseCredential = (value: string) => value.trim().toLowerCase();
/** Shortest Employee ID accepted as a sign-in. Shorter IDs can be guessed almost instantly. */
export const MIN_ID_SIGNIN_LENGTH = 4;
