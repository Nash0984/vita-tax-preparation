/**
 * Express application factory. Assembles all middleware + routes but does NOT
 * listen — so tests can drive the real app via supertest and index.ts can call
 * `.listen()`.
 */

import { refuseRealIdentifiers } from './identity/identifierGuard';
import { hideFromSearchEngines } from './platform/searchEngines';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, {
  type Request,
  type Response,
  type NextFunction,
  type Express,
} from 'express';
import { nanoid } from 'nanoid';

import {
  buildSessionMiddleware,
  attachUser,
  requireAuth,
} from './identity/auth';
import { tenantContext } from './platform/tenantContext';
import {
  attachErrorReporting,
  errorHandler,
  notFoundHandler,
} from './platform/errorHandler';
import { logger } from './platform/logger.service';
import { railwayClientAddress } from './platform/clientAddress';
import { pool } from './platform/db';
import { createReadinessHandler } from './platform/readiness';
import authRoutes from './identity/auth.routes';
import intakeRoutes from './intake/intake.routes';
import returnsRoutes from './filing/returns.routes';
import consentRoutes from './filing/consent.routes';
import efileRoutes from './filing/efile.routes';
import adminRoutes from './compliance/admin.routes';
import operationsRoutes from './compliance/operations.routes';
import vitaRulesRoutes from './tax/rulesAsCode.routes';
import postFilingRoutes from './compliance/postFiling.routes';
import taxpayerDocumentsRoutes from './intake/taxpayerDocuments.routes';
import ieeBenefitScreeningReferralRoutes from './integrations/ieeBenefitScreeningReferral.routes';
import taxScreenerParamsRoutes from './tax/taxScreenerParams.routes';
import { createHelpSearchRouter } from './help/helpSearch.routes';
import vitaToolsRoutes from './vita/tools/vitaTools.routes';
import paReturnsRoutes from './filing/paReturns.routes';
import form8879Routes from './vita/ceremony/form8879.routes';
import carryforwardRoutes from './vita/carryforward/carryforward.routes';
import diyFilingRoutes from './filing/diyFiling.routes';
import notificationsRoutes from './notifications/notifications.routes';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const protectedApiRouters = {
  intakeRoutes,
  returnsRoutes,
  consentRoutes,
  efileRoutes,
  adminRoutes,
  operationsRoutes,
  vitaRulesRoutes,
  postFilingRoutes,
  taxpayerDocumentsRoutes,
  ieeBenefitScreeningReferralRoutes,
  taxScreenerParamsRoutes,
  vitaToolsRoutes,
  paReturnsRoutes,
  form8879Routes,
  carryforwardRoutes,
  diyFilingRoutes,
  notificationsRoutes,
} as const;

type ProtectedRouterName = keyof typeof protectedApiRouters;
type ProtectedRouteBinding = {
  path: string;
  router: ProtectedRouterName;
  guard: 'requireAuth';
};

/**
 * Machine-readable declarations for every protected API mount in this
 * composition root. The root guard is deliberately added in addition to
 * router-local guards so removing one inside a feature router cannot make its
 * whole mount anonymous. Route/resource authorization remains in each router.
 *
 * /api/auth is intentionally mounted separately because login and one-time
 * identity ceremonies are public-by-design and have their own route guards.
 * /api/health is likewise the public liveness endpoint, and GET
 * /api/vita/search is the public, rate-limited help search
 * (server/help/helpSearch.routes.ts) that reads only shared help text.
 */
export const VITA_API_ROUTE_AUTHORIZATION_BINDINGS = [
  { path: '/api/intake', router: 'intakeRoutes', guard: 'requireAuth' },
  {
    path: '/api/tax',
    router: 'taxpayerDocumentsRoutes',
    guard: 'requireAuth',
  },
  {
    path: '/api/vita',
    router: 'taxpayerDocumentsRoutes',
    guard: 'requireAuth',
  },
  { path: '/api/returns', router: 'returnsRoutes', guard: 'requireAuth' },
  {
    path: '/api/post-filing',
    router: 'postFilingRoutes',
    guard: 'requireAuth',
  },
  { path: '/api', router: 'consentRoutes', guard: 'requireAuth' },
  { path: '/api/efile', router: 'efileRoutes', guard: 'requireAuth' },
  { path: '/api/admin', router: 'adminRoutes', guard: 'requireAuth' },
  { path: '/api/admin', router: 'operationsRoutes', guard: 'requireAuth' },
  { path: '/api/admin', router: 'vitaRulesRoutes', guard: 'requireAuth' },
  {
    path: '/api/integrations/iee',
    router: 'ieeBenefitScreeningReferralRoutes',
    guard: 'requireAuth',
  },
  {
    path: '/api/tax',
    router: 'taxScreenerParamsRoutes',
    guard: 'requireAuth',
  },
  { path: '/api/vita', router: 'vitaToolsRoutes', guard: 'requireAuth' },
  { path: '/api/pa-returns', router: 'paReturnsRoutes', guard: 'requireAuth' },
  { path: '/api/form8879', router: 'form8879Routes', guard: 'requireAuth' },
  { path: '/api/carryforward', router: 'carryforwardRoutes', guard: 'requireAuth' },
  { path: '/api/diy', router: 'diyFilingRoutes', guard: 'requireAuth' },
  { path: '/api/notifications', router: 'notificationsRoutes', guard: 'requireAuth' },
] as const satisfies readonly ProtectedRouteBinding[];

/**
 * Keep the composition-root guard list in sync with the actual mounted router
 * set. This check is intentionally independent of role/catalog reconciliation:
 * it verifies authentication/product-context enforcement only.
 */
export function assertCompleteVitaRouteBindings(
  routers: Record<string, unknown>,
  bindings: readonly { path: string; router: string; guard: string }[],
): void {
  const routerNames = Object.keys(routers).sort();
  const boundRouterNames = [
    ...new Set(bindings.map(({ router }) => router)),
  ].sort();
  const missing = routerNames.filter(
    (name) => !boundRouterNames.includes(name),
  );
  const unknown = boundRouterNames.filter(
    (name) => !routerNames.includes(name),
  );
  const invalid = bindings.filter(
    ({ path, guard }) =>
      (path !== '/api' && !path.startsWith('/api/')) || guard !== 'requireAuth',
  );

  if (missing.length || unknown.length || invalid.length) {
    throw new Error(
      `Invalid VITA API route authorization bindings: ${JSON.stringify({
        missing,
        unknown,
        invalid: invalid.map(({ path, router, guard }) => ({
          path,
          router,
          guard,
        })),
      })}`,
    );
  }
}

assertCompleteVitaRouteBindings(
  protectedApiRouters,
  VITA_API_ROUTE_AUTHORIZATION_BINDINGS,
);

export function resolveArtifactBasePath(
  configuredPath: string | undefined,
): string {
  const candidate = configuredPath?.trim() ?? '';
  if (!candidate || candidate === '/') return '';
  const normalized = candidate.replace(/\/+$/, '');
  const segments = normalized.split('/').slice(1);
  if (
    !normalized.startsWith('/') ||
    normalized.startsWith('//') ||
    /[?#\\%]/.test(normalized) ||
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        !/^[A-Za-z0-9._~-]+$/.test(segment),
    )
  ) {
    throw new Error(
      'jawn_vita_efile_diy_base_path must be a safe absolute URL path',
    );
  }
  return normalized;
}

export function stripArtifactBasePath(
  requestUrl: string,
  basePath: string,
): string {
  if (!basePath) return requestUrl;
  const queryIndex = requestUrl.indexOf('?');
  const pathname =
    queryIndex < 0 ? requestUrl : requestUrl.slice(0, queryIndex);
  const query = queryIndex < 0 ? '' : requestUrl.slice(queryIndex);
  if (pathname === basePath) return `/${query}`;
  if (pathname.startsWith(`${basePath}/`)) {
    return `${pathname.slice(basePath.length)}${query}`;
  }
  return requestUrl;
}

export function createApp(
  options: { sessionCookieSecure?: boolean } = {},
): Express {
  const basePath = resolveArtifactBasePath(
    process.env.jawn_vita_efile_diy_base_path,
  );
  const serveClient = process.env.jawn_vita_efile_diy_serve_client === '1';
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(railwayClientAddress());

  // Artifact routing preserves the public prefix when forwarding requests.
  // Strip it before the original /api and SPA routes handle the request.
  if (basePath) {
    app.use((req, _res, next) => {
      req.url = stripArtifactBasePath(req.url, basePath);
      next();
    });
  }

  // ---- Security headers ---------------------------------------------------
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=()',
    );
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self' https://storage.googleapis.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
    );
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // Out of search results until ALLOW_SEARCH_ENGINES=yes (see platform/searchEngines.ts).
  app.use(hideFromSearchEngines());

  // ---- Request id ---------------------------------------------------------
  app.use((req: Request, res: Response, next: NextFunction) => {
    const rawRequestId = req.get('x-request-id');
    const requestId =
      rawRequestId && /^[A-Za-z0-9._-]{1,64}$/.test(rawRequestId)
        ? rawRequestId
        : nanoid(16);
    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));
  // Refuse real-looking SSNs until live data is approved.
  app.use(refuseRealIdentifiers());

  // ---- Defense-in-depth CSRF origin check on state-changing requests ------
  const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!MUTATING_METHODS.has(req.method)) return next();
    const secFetchSite = req.get('sec-fetch-site')?.toLowerCase();
    const originHeader = req.get('origin');
    const refererHeader = req.get('referer');
    const requestHost = req.get('host')?.toLowerCase();
    const configuredOrigin = process.env.jawn_vita_efile_diy_webauthn_origin?.trim();
    const allowedHosts = new Set<string>();
    if (requestHost) allowedHosts.add(requestHost);
    if (configuredOrigin) {
      try {
        allowedHosts.add(new URL(configuredOrigin).host.toLowerCase());
      } catch {
        /* ignore invalid configured origin */
      }
    }
    const rejectCsrf = () => {
      res.status(403).json({
        error: {
          code: 'CSRF_ORIGIN_REJECTED',
          message: 'Cross-origin request rejected.',
          requestId: req.requestId,
        },
      });
    };
    if (originHeader !== undefined) {
      if (originHeader === 'null') return rejectCsrf();
      try {
        const originHost = new URL(originHeader).host.toLowerCase();
        if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) return rejectCsrf();
      } catch {
        return rejectCsrf();
      }
    } else if (refererHeader) {
      try {
        const refererHost = new URL(refererHeader).host.toLowerCase();
        if (allowedHosts.size > 0 && !allowedHosts.has(refererHost)) return rejectCsrf();
      } catch {
        return rejectCsrf();
      }
    }
    if (secFetchSite === 'cross-site' || (secFetchSite === 'same-site' && originHeader === undefined)) {
      return rejectCsrf();
    }
    next();
  });

  // ---- Session + auth + tenant -------------------------------------------
  app.use(
    buildSessionMiddleware({ secureCookie: options.sessionCookieSecure }),
  );
  app.use(attachUser);
  app.use(tenantContext);

  // ---- Health check (no DB required) -------------------------------------
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'vita-efile',
      time: new Date().toISOString(),
    });
  });

  // ---- Readiness (one select 1, 3 second limit; liveness stays /api/health) ----
  app.get('/api/health/ready', createReadinessHandler(() => pool.query('select 1')));

  // ---- API routes ---------------------------------------------------------
  // Identity ceremonies include public-by-design paths and retain their
  // route-specific guards. All other API mounts are wired from the explicit
  // authorization binding table above and receive a composition-root auth
  // guard in addition to their existing router-local checks.
  app.use('/api/auth', authRoutes);
  // Public help search. Mounted before the guarded /api/vita router so a
  // visitor who is not signed in can search; it serves only GET /search and
  // passes every other /api/vita request on to the guarded routers.
  app.use('/api/vita', createHelpSearchRouter());
  for (const binding of VITA_API_ROUTE_AUTHORIZATION_BINDINGS) {
    app.use(binding.path, requireAuth, protectedApiRouters[binding.router]);
  }

  // ---- Static client (explicit opt-in) ------------------------------------
  if (serveClient) {
    const candidates = [
      path.resolve(__dirname, '..', '..', 'dist', 'public'), // compiled: dist/server -> dist/public
      path.resolve(__dirname, '..', 'dist', 'public'), // tsx dev: server/ -> dist/public
    ];
    const clientDist =
      candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
    if (fs.existsSync(clientDist)) {
      app.use(express.static(clientDist));
      app.get('*', (req: Request, res: Response, next: NextFunction) => {
        if (req.path.startsWith('/api')) return next();
        res.sendFile(path.join(clientDist, 'index.html'));
      });
    } else {
      logger.warn('Client build not found; static serving disabled', {
        clientDist,
      });
    }
  }

  // ---- 404 + error handling ----------------------------------------------
  attachErrorReporting(app);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
