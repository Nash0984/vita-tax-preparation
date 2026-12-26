/**
 * The visitor's address on Railway.
 *
 * Express reads `req.ip` from X-Forwarded-For, counting one trusted hop. That
 * fits Render. Railway says its hop count is not fixed and names X-Real-IP as
 * the visitor's address, which its edge overwrites on every request
 * (https://docs.railway.com/networking/public-networking/specs-and-limits, read
 * 2026-12-26). On Railway only, this makes X-Real-IP the one value Express
 * sees, so sign-in limits and consent records use the visitor's address.
 *
 * Railway sets RAILWAY_ENVIRONMENT_ID itself. Elsewhere nothing changes, since
 * another host may pass on an X-Real-IP that the visitor made up.
 */
import { isIP } from 'node:net';
import type { RequestHandler } from 'express';

export function railwayClientAddress(environment: NodeJS.ProcessEnv = process.env): RequestHandler {
  if (!environment.RAILWAY_ENVIRONMENT_ID) return (_req, _res, next) => next();
  return (req, _res, next) => {
    const address = req.get('x-real-ip')?.trim() ?? '';
    if (isIP(address)) req.headers['x-forwarded-for'] = address;
    else delete req.headers['x-forwarded-for'];
    next();
  };
}
