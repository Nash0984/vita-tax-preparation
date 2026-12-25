/**
 * Password length policy constants.
 *
 * Pure module with no database or runtime dependencies, so request schemas and
 * unit tests can import it.
 *
 * Owner decision (2026-12-19): the minimum password length is 8 characters in
 * every JAWN product, and the platform owner can change it between 6 and 64.
 * NIST SP 800-63B-4 sets 15 characters for password-only sign-in and 8 with a
 * second factor, so 8 is the owner's choice below the password-only figure.
 * VITA staff also sign in with a passkey.
 */

/** Key of the row in product_settings. */
export const PASSWORD_MINIMUM_LENGTH_KEY = 'password_minimum_length';

/** Value used until the platform owner saves a different one. */
export const PASSWORD_MINIMUM_LENGTH_DEFAULT = 8;
/** Hard floor. The server rejects anything below it, whatever is stored. */
export const PASSWORD_MINIMUM_LENGTH_FLOOR = 6;
/** Highest value the platform owner can set. */
export const PASSWORD_MINIMUM_LENGTH_CEILING = 64;
/** Longest accepted password. Bounds hashing cost for oversized input. */
export const PASSWORD_MAXIMUM_LENGTH = 128;

export function isValidPasswordMinimumLength(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= PASSWORD_MINIMUM_LENGTH_FLOOR &&
    value <= PASSWORD_MINIMUM_LENGTH_CEILING
  );
}

/**
 * Turns a stored value into a safe minimum length. Non-numeric input gives the
 * default. Numeric input is clamped into the allowed range, so a damaged row
 * can never drop the minimum below the floor.
 */
export function normalizePasswordMinimumLength(raw: unknown): number {
  const numeric =
    typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
    return PASSWORD_MINIMUM_LENGTH_DEFAULT;
  }
  return Math.min(
    PASSWORD_MINIMUM_LENGTH_CEILING,
    Math.max(PASSWORD_MINIMUM_LENGTH_FLOOR, Math.trunc(numeric)),
  );
}
