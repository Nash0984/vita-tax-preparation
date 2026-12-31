/**
 * Keep a demo site out of search results, and refuse identifiers that look like a
 * real person's on demo sites and unapproved production servers.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { demoModeStatus } from './demoMode';

/** The made-up range the practice households use: 900-70-xxxx. */
const PRACTICE_SSN = /^90070\d{4}$/;
const SSN_FIELD = /(ssn|itin|social|taxpayerid)/i;
const SSN_META_SUFFIX = /(hash|index|keyid|last4)$/i;

/** Field path of the first SSN-shaped value outside the practice range, or null. */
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
        if (digits.length === 9 && !PRACTICE_SSN.test(digits)) return childPath;
      } else {
        const found = findRealIdentifier(child, childPath);
        if (found) return found;
      }
    }
  }
  return null;
}

/** X-Robots-Tag on every answer, and a robots.txt that disallows everything. */
export function demoNoIndex(env: () => NodeJS.ProcessEnv = () => process.env): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!demoModeStatus(env()).enabled) return next();
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method === 'GET' && req.path === '/robots.txt') {
      res.type('text/plain').send('User-agent: *\nDisallow: /\n');
      return;
    }
    next();
  };
}

/**
 * Writes that carry an SSN-shaped value outside the practice range are refused with 422,
 * in demo mode and on any server other than a test or development run, until VITA_LIVE_DATA=approved.
 */
export function refuseRealIdentifiers(env: () => NodeJS.ProcessEnv = () => process.env): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const current = env();
    const demo = demoModeStatus(current).enabled;
    // Closed unless the server says it is a test or development run: a host may set no NODE_ENV.
    const local = current.NODE_ENV === 'test' || current.NODE_ENV === 'development';
    const unapproved = !local && current.VITA_LIVE_DATA !== 'approved';
    if (!demo && !unapproved) return next();
    if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
    const field = findRealIdentifier(req.body);
    if (!field) return next();
    res.status(422).json({
      error: {
        code: demo ? 'DEMO_REAL_INFORMATION' : 'LIVE_DATA_NOT_APPROVED',
        message: demo
          ? 'This is a practice site. Use a made-up number that starts with 900-70, not a real one.'
          : 'This site is not approved for real taxpayer information. Use a made-up number that starts with 900-70.',
        field,
        requestId: req.requestId,
      },
    });
  };
}
