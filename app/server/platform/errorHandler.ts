/**
 * Final error handler. NEVER echoes request bodies or FTI back to the client.
 * Returns { error: { code, message, requestId } } with a generic message for
 * 5xx. Full (redacted) detail is logged server-side.
 *
 * Optional crash reporting to a self-hosted GlitchTip server that the agency
 * runs inside its own FedRAMP Moderate (or higher) boundary. GlitchTip accepts
 * the Sentry Node SDK with a DSN. When SENTRY_DSN is set, server errors
 * (status >= 500) are sent there. When it is unset, the SDK is never started
 * and nothing is sent.
 *
 * Data handled: crash reports. `scrubErrorEvent` keeps only the error type,
 * stack frames, request method and URL path, and runtime facts, then runs the
 * logger's `redact`. Error messages, request bodies, query strings, cookies,
 * user fields, extra data, breadcrumb messages and data, and local variables
 * never leave the process, so names, EINs, SSNs, bank numbers and dollar
 * amounts are not sent.
 *
 * Network: the SDK transport sends through `globalThis.fetch`, which the
 * outbound-integration allowlist in `integrationGuard.ts` wraps, so the
 * GlitchTip host is checked and audited like every other integration.
 */

import * as Sentry from '@sentry/node';
import type { Express, Request, Response, NextFunction } from 'express';
import { createLogger, redact } from '../platform/logger.service';
import { requestTransactionFailed } from './requestTransactionState';
import { isDatabaseUnavailableError } from './databaseUnavailable';

const DATABASE_UNAVAILABLE_STATUS = 503;
const RETRY_AFTER_SECONDS = '30';

const log = createLogger('error');

export interface HttpError extends Error {
  status?: number;
  statusCode?: number;
  code?: string;
  expose?: boolean;
}

// PostgreSQL SQLSTATE 23505 unique_violation (PostgreSQL 16 manual,
// Appendix A). drizzle-orm wraps the driver error as DrizzleQueryError.cause.
const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  for (let current = err, depth = 0; current && depth < 3; depth += 1) {
    if ((current as { code?: unknown }).code === UNIQUE_VIOLATION) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Resource not found',
      requestId: req.requestId,
    },
  });
}

interface ErrorBody {
  code: string;
  message: string;
}

/** HTTP status for an error: a unique violation with no status is a 409. */
function statusFor(err: HttpError): { status: number; conflict: boolean } {
  if (isDatabaseUnavailableError(err)) return { status: DATABASE_UNAVAILABLE_STATUS, conflict: false };
  const explicit = err.status || err.statusCode;
  if (explicit) return { status: explicit, conflict: false };
  if (isUniqueViolation(err)) return { status: 409, conflict: true };
  return { status: 500, conflict: false };
}

/** The response body for a status. Server errors never echo internals or FTI. */
function bodyFor(err: HttpError, status: number, conflict: boolean): ErrorBody {
  if (isDatabaseUnavailableError(err)) {
    return { code: 'DATABASE_UNAVAILABLE', message: 'The database is not available. Try again shortly.' };
  }
  if (status >= 500) {
    return {
      code: err.code || 'INTERNAL_ERROR',
      message: 'An internal error occurred',
    };
  }
  if (conflict) {
    return {
      code: 'CONFLICT',
      message:
        'A record with these details already exists. Change the details and try again.',
    };
  }
  // 4xx: it's safe to return the (developer-supplied) message, but never bodies.
  const message =
    err.expose === false
      ? 'Request could not be processed'
      : err.message || 'Request error';
  return { code: err.code || 'REQUEST_ERROR', message };
}

export function errorHandler(
  err: HttpError,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void {
  // A duplicate of a record that must be unique is the caller's conflict
  // (RFC 9110 section 15.5.10, 409 Conflict), not a server failure.
  const { status, conflict } = statusFor(err);
  const requestId = req.requestId;
  (
    res as Response & {
      [requestTransactionFailed]?: boolean;
    }
  )[requestTransactionFailed] = true;

  // Log full detail server-side. The logger redacts the Error from its own
  // fields (redactError), so a failed query's bound values never reach the log.
  log.error('Request error', {
    requestId,
    method: req.method,
    path: req.path,
    status,
    code: err.code,
    error: err,
  });

  if (res.headersSent) return;
  if (status === DATABASE_UNAVAILABLE_STATUS && isDatabaseUnavailableError(err)) {
    res.setHeader('Retry-After', RETRY_AFTER_SECONDS);
  }
  res
    .status(status)
    .json({ error: { ...bodyFor(err, status, conflict), requestId } });
}

/**
 * Remove taxpayer data and credentials from a crash report before it leaves
 * the process (SDK `beforeSend`). IRC 7216 return information and FTI must
 * never reach a party outside the agency boundary.
 *
 * Builds a new event from a fixed list of fields, so anything the SDK or app
 * code adds later is dropped by default. Free text (error messages, log
 * messages, breadcrumb messages) is dropped because a regular expression
 * cannot find a person's name. The result then runs through `redact`.
 */
export function scrubErrorEvent<T extends Sentry.Event>(event: T): T {
  const safeHeaders = new Set([
    'accept',
    'content-length',
    'content-type',
    'user-agent',
    'x-request-id',
  ]);
  const safeContexts = new Set(['app', 'culture', 'device', 'os', 'runtime']);

  const kept: Sentry.Event = {
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    sdk: event.sdk,
  };
  if (event.type) kept.type = event.type;

  if (event.exception?.values) {
    kept.exception = {
      values: event.exception.values.map((exception) => ({
        type: exception.type,
        mechanism: exception.mechanism && {
          type: exception.mechanism.type,
          handled: exception.mechanism.handled,
        },
        stacktrace: exception.stacktrace && {
          frames: exception.stacktrace.frames?.map((frame) => ({
            filename: frame.filename,
            module: frame.module,
            function: frame.function,
            lineno: frame.lineno,
            colno: frame.colno,
            in_app: frame.in_app,
          })),
        },
      })),
    };
  }

  if (event.request) {
    let path: string | undefined;
    try {
      path = event.request.url
        ? new URL(event.request.url, 'http://path.invalid').pathname
        : undefined;
    } catch {
      path = undefined;
    }
    kept.request = {
      method: event.request.method,
      url: path,
      headers: Object.fromEntries(
        Object.entries(event.request.headers ?? {}).filter(([name]) =>
          safeHeaders.has(name.toLowerCase()),
        ),
      ),
    };
  }

  if (event.contexts) {
    kept.contexts = Object.fromEntries(
      Object.entries(event.contexts).filter(([name]) => safeContexts.has(name)),
    );
  }

  if (event.breadcrumbs) {
    kept.breadcrumbs = event.breadcrumbs.map((breadcrumb) => ({
      timestamp: breadcrumb.timestamp,
      type: breadcrumb.type,
      category: breadcrumb.category,
      level: breadcrumb.level,
    }));
  }

  return redact(kept) as T;
}

/**
 * Start crash reporting to the agency's self-hosted GlitchTip when SENTRY_DSN
 * is set. Returns whether it started.
 *
 * - Every SDK v11 `dataCollection` personal-data category is off.
 * - Tracing stays off: no `tracesSampleRate`.
 * - Request and process sessions are off: GlitchTip does not support sessions.
 * - The transport posts with `globalThis.fetch` at send time. `index.ts`
 *   installs the outbound-integration allowlist over that `fetch`, and
 *   `integrationGuard.ts` adds the SENTRY_DSN host to the allowlist, so any
 *   other host is blocked and audited. The SDK's default `node:https`
 *   transport would skip that check.
 * - A DSN that is not a valid http(s) URL does not start reporting.
 */
export function startErrorReporting(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  const dsn = environment.SENTRY_DSN?.trim();
  if (!dsn) return false;
  try {
    const parsedDsn = new URL(dsn);
    const isLocalhost = ['localhost', '127.0.0.1', '::1'].includes(parsedDsn.hostname.toLowerCase());
    if (parsedDsn.protocol !== 'https:' && !(parsedDsn.protocol === 'http:' && isLocalhost)) {
      throw new Error('protocol');
    }
  } catch {
    log.warn('SENTRY_DSN is not a valid https URL (http allowed on localhost only); crash reporting is off');
    return false;
  }
  Sentry.init({
    dsn,
    environment: environment.NODE_ENV,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    integrations: (defaults) => [
      ...defaults.filter(
        (integration) =>
          integration.name !== 'ProcessSession' &&
          integration.name !== 'Http' &&
          integration.name !== 'Express',
      ),
      Sentry.httpIntegration({ sessions: false }),
      Sentry.expressIntegration({
        shouldHandleError: (err) => statusFor(err as HttpError).status >= 500,
      }),
    ],
    sendClientReports: false,
    transport: (options) =>
      Sentry.createTransport(options, (request) =>
        Sentry.suppressTracing(() =>
          globalThis
            .fetch(options.url, {
              method: 'POST',
              headers: options.headers,
              redirect: 'manual',
              signal: AbortSignal.timeout(5_000),
              // Copy into an ArrayBuffer-backed array: fetch's BodyInit in
              // @types/node 25 does not accept Uint8Array<ArrayBufferLike>.
              body:
                typeof request.body === 'string'
                  ? request.body
                  : new Uint8Array(request.body),
            })
            .then((response) => {
              void response.body?.cancel();
              return {
                statusCode: response.status,
                headers: {
                  'retry-after': response.headers.get('retry-after'),
                  'x-sentry-rate-limits': response.headers.get(
                    'x-sentry-rate-limits',
                  ),
                },
              };
            }),
        ),
      ),
    beforeSend: scrubErrorEvent,
    beforeBreadcrumb: (breadcrumb) =>
      redact({
        timestamp: breadcrumb.timestamp,
        type: breadcrumb.type,
        category: breadcrumb.category,
        level: breadcrumb.level,
      }) as Sentry.Breadcrumb,
  });
  return true;
}

/**
 * In Sentry Node SDK v11+, `expressIntegration({ shouldHandleError })`
 * registered in `startErrorReporting` captures Express errors automatically
 * with our `statusFor` filter (excluding 4xx and PostgreSQL 23505 conflicts).
 * Calling deprecated `Sentry.setupExpressErrorHandler(app)` bypasses that
 * filter and treats errors without `.status`/`.statusCode` as 500.
 * Kept exported so existing app wiring remains unchanged.
 */
export function attachErrorReporting(_app: Express): void {
  // Handled by Sentry.expressIntegration({ shouldHandleError }) in startErrorReporting.
}
