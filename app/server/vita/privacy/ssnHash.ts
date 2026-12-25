/**
 * SSN blind index for cross-year returning-client detection.
 *
 * The keyed HMAC is injected: the key lives in the deployment's key service,
 * never in this module. Raw SSNs are not logged, returned or stored. The blind
 * index is tenant-scoped, so one taxpayer gets different values at two sites.
 *
 * Standards: IRS Pub 1075 (FTI safeguards), NIST SP 800-53 IA-5.
 */
import { timingSafeEqual } from 'node:crypto';

/** Keyed, versioned, tenant-scoped HMAC of 9 bare digits. Supplied by the deployment. */
export interface BlindIndexProvider {
  hmacSsn(digits: string, tenantId: string | null | undefined): string;
}

/** Digits only, or null unless exactly 9 digits. */
export function normalizeSsn(ssn: unknown): string | null {
  if (typeof ssn !== 'string') return null;
  const digits = ssn.replace(/\D/g, '');
  return /^\d{9}$/.test(digits) ? digits : null;
}

export function createSsnHasher(provider: BlindIndexProvider) {
  return {
    /** "123-45-6789", "123456789" and "123 45 6789" give one value. Null on bad input. */
    hashSsn(ssn: string, tenantId: string | null | undefined): string | null {
      const digits = normalizeSsn(ssn);
      return digits ? provider.hmacSsn(digits, tenantId) : null;
    },
  };
}

/** Constant-time comparison. False when either side is missing. */
export function ssnHashesMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** XXX-XX-1234. For previews, logs and screens. Unusable input gives "XXX-XX-XXXX". */
export function maskSsn(ssn: unknown): string {
  const digits = normalizeSsn(ssn);
  return digits ? `XXX-XX-${digits.slice(5)}` : 'XXX-XX-XXXX';
}
