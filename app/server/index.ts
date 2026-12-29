/**
 * Standalone VITA e-file server entrypoint.
 *
 * Boot sequence:
 *  0. Start crash reporting to the agency's self-hosted GlitchTip when
 *     SENTRY_DSN is set (off otherwise). Its transport uses global fetch, so
 *     the guard installed in step 1 checks every report.
 *  1. Install the integration guard (network egress allowlist) FIRST.
 *  2. Refuse to boot if the session secret is missing.
 *  3. Security headers, JSON body parsing, request id, session, user/tenant.
 *  4. Mount API under /api, health check at /api/health.
 *  5. Serve the built client + SPA fallback only when jawn_vita_efile_diy_serve_client=1.
 *  6. Listen on jawn_vita_efile_diy_port || PORT || 3004, host 0.0.0.0, with graceful shutdown.
 */

import * as Sentry from '@sentry/node';
import { createRequire } from 'node:module';

import { installIntegrationGuard } from './platform/integrationGuard';
import { logger } from './platform/logger.service';
import {
  assertRestrictedDatabaseRole,
  assertTenantRlsCoverage,
  closeDatabase,
} from './platform/db';
import { createVitaPoolConfig } from './platform/databaseConfig';
import { createApp } from './app';
import { runStartupBoundaryChecks } from './platform/startupGate';
import { assertDemoModeCompatible, demoModeStatus, resetDemoData } from './identity/demoMode';
import { assertAuditIntegrityConfigured } from './compliance/audit';
import { startSeasonalPurgeScheduler } from './compliance/seasonalRetention';
import { startErrorReporting } from './platform/errorHandler';

// ---- 0. Crash reporting to self-hosted GlitchTip (only when SENTRY_DSN is set)
startErrorReporting();

// ---- Security safety gates ------------------------------------------------
if (
  !process.env.jawn_vita_efile_diy_session_secret &&
  !process.env.SESSION_SECRET
) {
  logger.error('Session secret missing. Refusing to boot.');
  process.exit(1);
}
try {
  assertAuditIntegrityConfigured();
} catch (error) {
  logger.error(
    error instanceof Error ? error.message : 'Audit integrity key missing',
  );
  process.exit(1);
}

try {
  assertDemoModeCompatible(process.env);
} catch (error) {
  logger.error(error instanceof Error ? error.message : 'Demo mode check failed');
  process.exit(1);
}

// The database owner address belongs to the deploy steps. The start command removes it.
if (process.env.JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL) {
  logger.error(
    'JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL is set in the web process. Start it with env -u JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL.',
  );
  process.exit(1);
}

// ---- 1. Network egress guard (before anything can make a request) --------
installIntegrationGuard();

// Validate the concrete runtime URL before the session store is constructed.
createVitaPoolConfig();
const app = createApp();

// ---- Listen ---------------------------------------------------------------
const port =
  Number(process.env.jawn_vita_efile_diy_port ?? process.env.PORT) || 3004;
const host = '0.0.0.0';

let server: ReturnType<typeof app.listen>;
let seasonalPurgeScheduler: ReturnType<typeof startSeasonalPurgeScheduler> = null;
const startupChecks = [assertRestrictedDatabaseRole, assertTenantRlsCoverage];
if (demoModeStatus(process.env).enabled) {
  startupChecks.push(async () => {
    try {
      await resetDemoData();
      logger.info('Demo data restored');
    } catch (error) {
      logger.error('Demo data reset failed', {
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
  });
}
await runStartupBoundaryChecks(startupChecks, () => {
  server = app.listen(port, host, () => {
    seasonalPurgeScheduler = startSeasonalPurgeScheduler();
    if (process.connected) process.send?.('api-ready');
    logger.info('VITA e-file server listening', { port, host });
  });
});

// keep createRequire referenced (parity with lazy requires elsewhere)
void createRequire;

// ---- Graceful shutdown ----------------------------------------------------
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down', { signal });
  seasonalPurgeScheduler?.stop();
  server?.closeIdleConnections?.();
  const finish = async () => {
    try {
      await closeDatabase();
    } catch {
      /* ignore */
    }
    try {
      if (Sentry.isInitialized()) await Sentry.close(2000);
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  if (server) {
    server.close(() => {
      void finish();
    });
  } else {
    void finish();
  }
  // Force-exit if it hangs.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export { app, server };
