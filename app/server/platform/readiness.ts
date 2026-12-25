/**
 * Readiness probe: one `select 1` with a time limit. 200 `{status:'ok'}` or 503
 * `{status:'degraded'}`. The body never carries error text, host names or
 * settings. /api/health stays the liveness probe and does not touch the database.
 */
import type { Request, RequestHandler, Response } from 'express';
import { createLogger } from './logger.service';

const log = createLogger('readiness');

export const READINESS_TIMEOUT_MS = 3000;
const HTTP_OK = 200;
const HTTP_UNAVAILABLE = 503;

type ReadinessQuery = () => Promise<unknown>;

/** Resolves true when the query finishes inside the limit, false on error or timeout. */
async function isReady(query: ReadinessQuery, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<false>(resolve => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    const outcome = await Promise.race([
      Promise.resolve()
        .then(query)
        .then(() => true as const),
      limit,
    ]);
    return outcome;
  } catch (error) {
    // Name the error class only. The message can carry a host name or a setting.
    log.warn('Readiness check failed', { errorName: error instanceof Error ? error.name : 'unknown' });
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createReadinessHandler(
  query: ReadinessQuery,
  timeoutMs: number = READINESS_TIMEOUT_MS,
): RequestHandler {
  return async (_req: Request, res: Response) => {
    const ready = await isReady(query, timeoutMs);
    res.setHeader('Cache-Control', 'no-store');
    res.status(ready ? HTTP_OK : HTTP_UNAVAILABLE).json({ status: ready ? 'ok' : 'degraded' });
  };
}
