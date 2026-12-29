/**
 * Tenant context: derive tenantId from the authenticated user and attach it to
 * the request. All data queries must be tenant-scoped using req.tenant.tenantId.
 */

import type { Request, Response, NextFunction } from 'express';
import { beginTenantDatabaseContext } from './db';
import { createLogger } from './logger.service';
import {
  requestTransactionFailed,
  runAfterRollbackTasks,
} from './requestTransactionState';

export { requestTransactionFailed } from './requestTransactionState';

const log = createLogger('tenantContext');

export function requireProductTenantId(
  tenantId: string | null | undefined,
): string {
  if (!tenantId?.trim()) {
    throw Object.assign(new Error('An authenticated VITA tenant is required'), {
      statusCode: 403,
      code: 'TENANT_CONTEXT_REQUIRED',
    });
  }
  return tenantId;
}

export async function tenantContext(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (req.user) {
    try {
      req.tenant = { tenantId: requireProductTenantId(req.user.tenantId) };
      const context = await beginTenantDatabaseContext(req.tenant.tenantId);
      const originalEnd = res.end.bind(res);
      const callOriginalEnd = originalEnd as (
        ...args: unknown[]
      ) => Response;
      let ending = false;
      let disconnected = false;
      const tenantTransactionEnd = function (
        ...args: unknown[]
      ): Response {
        if (ending) return res;
        ending = true;
        void (async () => {
          const failed =
            (
              res as Response & {
                [requestTransactionFailed]?: boolean;
              }
            )[requestTransactionFailed] === true || res.statusCode >= 500;
          try {
            await context.finalize(failed ? 'rollback' : 'commit');
            if (failed) await runAfterRollbackTasks(req);
            if (!disconnected && !res.destroyed) callOriginalEnd(...args);
          } catch (error) {
            log.error('Failed to finalize tenant database transaction', {
              requestId: req.requestId,
              error,
            });
            if (!disconnected && !res.destroyed && !res.headersSent) {
              res.statusCode = 503;
              res.removeHeader('Content-Length');
              res.removeHeader('ETag');
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              callOriginalEnd(
                JSON.stringify({
                  error: {
                    code: 'REQUEST_PERSISTENCE_FAILED',
                    message: 'The request could not be completed safely',
                    requestId: req.requestId,
                  },
                }),
              );
            } else if (!disconnected && !res.destroyed) {
              res.destroy(error instanceof Error ? error : undefined);
            }
          }
        })();
        return res;
      };
      res.end = tenantTransactionEnd as Response['end'];
      res.once('close', () => {
        disconnected = true;
        if (res.writableEnded || ending) return;
        ending = true;
        void context.finalize('rollback').catch((error: unknown) => {
          log.error('Failed to roll back disconnected tenant transaction', {
            requestId: req.requestId,
            error,
          });
        });
      });
      context.run(next);
      return;
    } catch (error) {
      next(error);
      return;
    }
  }
  next();
}

/**
 * Helper to assert a resource belongs to the request tenant. Returns true when
 * the resource is accessible.
 */
export function isSameTenant(
  req: Request,
  resourceTenantId: string | null | undefined,
): boolean {
  if (!req.tenant) return false;
  if (!req.tenant.tenantId.trim() || !resourceTenantId?.trim()) return false;
  return req.tenant.tenantId === resourceTenantId;
}
