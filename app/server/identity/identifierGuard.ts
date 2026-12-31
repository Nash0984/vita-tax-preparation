/**
 * Refuse identifiers that look like a real person's until the owner approves this
 * deployment for real taxpayer information (VITA_LIVE_DATA=approved).
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** The made-up range test data uses: 900-70-xxxx. */
const TEST_SSN = /^90070\d{4}$/;
const SSN_FIELD = /(ssn|itin|social|taxpayerid)/i;
const SSN_META_SUFFIX = /(hash|index|keyid|last4)$/i;

/** Field path of the first SSN-shaped value outside the test range, or null. */
export function findRealIdentifier(value: unknown, path = ''): string | null {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findRealIdentifier(value[index], `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path ? `${path}.${key}` : key;
      if (typeof child === 'string' && SSN_FIELD.test(key) && !SSN_META_SUFFIX.test(key)) {
        const digits = child.replace(/\D/g, '');
        if (digits.length === 9 && !TEST_SSN.test(digits)) return childPath;
      } else {
        const found = findRealIdentifier(child, childPath);
        if (found) return found;
      }
    }
  }
  return null;
}

/**
 * Writes that carry an SSN-shaped value outside the test range are refused with 422.
 * The check is off only in test and development runs, or once live data is approved.
 */
export function refuseRealIdentifiers(env: () => NodeJS.ProcessEnv = () => process.env): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const current = env();
    // Closed unless the server says it is a test or development run: a host may set no NODE_ENV.
    const local = current.NODE_ENV === 'test' || current.NODE_ENV === 'development';
    if (local || current.VITA_LIVE_DATA === 'approved') return next();
    if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
    const field = findRealIdentifier(req.body);
    if (!field) return next();
    res.status(422).json({
      error: {
        code: 'LIVE_DATA_NOT_APPROVED',
        message: 'This site cannot accept real taxpayer information yet. Use a test number that starts with 900-70.',
        field,
        requestId: req.requestId,
      },
    });
  };
}
