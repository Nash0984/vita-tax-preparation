/**
 * Rate limits for the two public sign-in paths. The app trusts one proxy hop
 * (`trust proxy` 1), which is how Render fronts a web service, so `req.ip` is
 * the address the proxy appended. A value a client puts at the front of
 * X-Forwarded-For does not change the key. On Railway the address comes from
 * X-Real-IP instead (platform/clientAddress.ts).
 */
import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';

const HTTP_TOO_MANY_REQUESTS = 429;

function limiter(options: {
  windowMs: number;
  limit: number;
  skipSuccessfulRequests: boolean;
  message: string;
  requestWasSuccessful?: (req: Request, res: Response) => boolean;
}): RequestHandler {
  return rateLimit({
    requestWasSuccessful: options.requestWasSuccessful,
    windowMs: options.windowMs,
    limit: options.limit,
    skipSuccessfulRequests: options.skipSuccessfulRequests,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(HTTP_TOO_MANY_REQUESTS).json({
        error: { code: 'RATE_LIMITED', message: options.message, requestId: req.requestId },
      });
    },
  });
}

/** Error codes of a wrong or malformed sign-in. The first step of a staff sign-in answers 401 MFA_REQUIRED, which is not a failure. */
const FAILED_SIGN_IN_CODES = new Set(['INVALID_CREDENTIALS', 'INVALID_INPUT']);

/** 10 failed password sign-ins per address in 15 minutes. Other answers, including MFA_REQUIRED, do not count. */
export function createLoginLimiter(): RequestHandler {
  const inner = limiter({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    message: 'Too many sign-in attempts. Wait 15 minutes, then try again.',
    requestWasSuccessful: (_req, res) => !FAILED_SIGN_IN_CODES.has(String(res.locals.signInErrorCode ?? '')),
  });
  return (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body?: unknown) => {
      const code = (body as { error?: { code?: unknown } } | undefined)?.error?.code;
      if (typeof code === 'string') res.locals.signInErrorCode = code;
      return json(body);
    };
    inner(req, res, next);
  };
}

/** 60 practice sign-ins per address per minute. */
export function createDemoSignInLimiter(): RequestHandler {
  return limiter({
    windowMs: 60_000,
    limit: 60,
    skipSuccessfulRequests: false,
    message: 'Too many practice sign-ins. Wait one minute, then try again.',
  });
}

/** 10 failed authority appointment/activation requests per address in 15 minutes. */
export function createAuthorityLimiter(): RequestHandler {
  return limiter({
    windowMs: 15 * 60_000,
    limit: 10,
    skipSuccessfulRequests: true,
    message: 'Too many authority requests. Wait 15 minutes, then try again.',
  });
}

/** 20 failed WebAuthn MFA step requests per address in 15 minutes. */
export function createMfaLimiter(): RequestHandler {
  return limiter({
    windowMs: 15 * 60_000,
    limit: 20,
    skipSuccessfulRequests: true,
    message: 'Too many passkey verification attempts. Wait 15 minutes, then try again.',
  });
}
