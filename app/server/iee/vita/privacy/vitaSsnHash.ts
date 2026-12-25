/**
 * VITA SSN Hash Utility — GAP-VITA-004
 *
 * Provides the server-only keyed blind index of taxpayer SSNs for cross-year
 * returning-client detection. Raw SSN values must NEVER be logged, returned in
 * API responses, placed in URLs, or stored as plaintext.
 *
 * Legal basis:
 *   IRS Pub 1075 — Federal Tax Information safeguards
 *   26 CFR 1.6109-1 — Taxpayer identifying number requirements
 *   NIST SP 800-53 IA-5 — Authenticator management (one-way hash)
 */

import { timingSafeEqual } from 'node:crypto';
import { hmacVitaSsnBlindIndex } from './piiBlindIndex';

/**
 * Compute a versioned, tenant-scoped HMAC blind index of a normalized SSN.
 *
 * Normalization strips all non-digit characters so that "123-45-6789", // gitleaks:allow
 * "123456789", and "123 45 6789" all produce the same hash.
 *
 * @param ssn  Raw SSN string (hyphens, spaces, etc. are stripped before hashing)
 * @returns    versioned HMAC value, or null if the input is not exactly 9 digits
 */
export function hashSsn(
  ssn: string,
  tenantId: string | null | undefined,
): string | null {
  if (!ssn || typeof ssn !== 'string') return null;
  const digits = ssn.replace(/\D/g, '');
  if (!/^\d{9}$/.test(digits)) return null;
  return hmacVitaSsnBlindIndex(digits, tenantId);
}

/**
 * Safely compare two SSN hash values in constant time to avoid timing attacks.
 * Returns false if either argument is null or undefined.
 */
export function ssnHashesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
