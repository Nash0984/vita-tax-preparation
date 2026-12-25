import express from 'express';
import { EventEmitter } from 'node:events';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const transactionState = vi.hoisted(() => ({
  outcomes: [] as Array<'commit' | 'rollback'>,
  failCommit: false,
  blockCommit: false,
  releaseCommit: undefined as (() => void) | undefined,
}));

vi.mock('../../server/platform/db', () => ({
  beginTenantDatabaseContext: async (_tenantId: string) => ({
    run: (callback: () => void) => callback(),
    finalize: async (outcome: 'commit' | 'rollback' = 'commit') => {
        transactionState.outcomes.push(outcome);
        if (outcome === 'commit' && transactionState.failCommit) {
          throw new Error('simulated commit failure');
        }
        if (outcome === 'commit' && transactionState.blockCommit) {
          await new Promise<void>((resolve) => {
            transactionState.releaseCommit = resolve;
          });
        }
      },
    }),
}));

import { errorHandler } from '../../server/platform/errorHandler';
import { tenantContext } from '../../server/platform/tenantContext';

function appWith(route: express.RequestHandler) {
  const app = express();
  app.use((req, _res, next) => {
    req.user = {
      id: 'admin-a',
      username: 'admin-a',
      role: 'admin',
      tenantId: 'tenant-a',
    };
    req.requestId = 'request-a';
    next();
  });
  app.use(tenantContext);
  app.get('/test', route);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  transactionState.outcomes.length = 0;
  transactionState.failCommit = false;
  transactionState.blockCommit = false;
  transactionState.releaseCommit = undefined;
});

describe('tenant request transaction lifecycle', () => {
  it('commits before returning a successful response', async () => {
    const response = await request(
      appWith((_req, res) => {
        res.json({ ok: true });
      }),
    ).get('/test');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(transactionState.outcomes).toEqual(['commit']);
  });

  it('rolls back when a route reaches the error handler', async () => {
    const response = await request(
      appWith((_req, _res, next) => {
        next(new Error('simulated route failure'));
      }),
    ).get('/test');

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(transactionState.outcomes).toEqual(['rollback']);
  });

  it('returns 409 and rolls back when a wrapped unique violation reaches the error handler', async () => {
    const response = await request(
      appWith((_req, _res, next) => {
        // drizzle-orm DrizzleQueryError keeps the driver error as `cause`.
        next(
          Object.assign(new Error('Failed query: insert\nparams: x'), {
            cause: Object.assign(new Error('duplicate key value'), {
              code: '23505',
            }),
          }),
        );
      }),
    ).get('/test');

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('CONFLICT');
    expect(transactionState.outcomes).toEqual(['rollback']);
  });

  it('rejects an authenticated request with no tenant before opening a tenant transaction', async () => {
    const app = express();
    app.use((req, _res, next) => {
      req.user = {
        id: 'admin-a',
        username: 'admin-a',
        role: 'admin',
        tenantId: '',
      };
      req.requestId = 'request-a';
      next();
    });
    app.use(tenantContext);
    app.get('/test', (_req, res) => res.json({ ok: true }));
    app.use(errorHandler);

    const response = await request(app).get('/test');

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('TENANT_CONTEXT_REQUIRED');
    expect(transactionState.outcomes).toEqual([]);
  });

  it('does not report success when PostgreSQL rejects the commit', async () => {
    transactionState.failCommit = true;
    const response = await request(
      appWith((_req, res) => {
        res.json({ ok: true });
      }),
    ).get('/test');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe(
      'REQUEST_PERSISTENCE_FAILED',
    );
    expect(transactionState.outcomes).toEqual(['commit']);
  });

  it('rolls back when the client disconnects before a response completes', async () => {
    const response = new EventEmitter() as EventEmitter & {
      end: (...args: unknown[]) => unknown;
      statusCode: number;
      writableEnded: boolean;
    };
    response.end = () => response;
    response.statusCode = 200;
    response.writableEnded = false;
    const req = {
      user: {
        id: 'admin-a',
        username: 'admin-a',
        role: 'admin',
        tenantId: 'tenant-a',
      },
    };

    await tenantContext(
      req as never,
      response as never,
      () => undefined,
    );
    response.emit('close');
    await new Promise((resolve) => setImmediate(resolve));

    expect(transactionState.outcomes).toEqual(['rollback']);
  });

  it('does not write response bytes when the client disconnects after commit begins', async () => {
    transactionState.blockCommit = true;
    const originalEnd = vi.fn();
    const response = new EventEmitter() as EventEmitter & {
      end: (...args: unknown[]) => unknown;
      statusCode: number;
      writableEnded: boolean;
      destroyed: boolean;
    };
    response.end = originalEnd;
    response.statusCode = 200;
    response.writableEnded = false;
    response.destroyed = false;
    const req = {
      user: {
        id: 'admin-a',
        username: 'admin-a',
        role: 'admin',
        tenantId: 'tenant-a',
      },
    };

    await tenantContext(req as never, response as never, () => {
      response.end('success');
    });
    while (!transactionState.releaseCommit) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    response.emit('close');
    transactionState.releaseCommit();
    await new Promise((resolve) => setImmediate(resolve));

    expect(transactionState.outcomes).toEqual(['commit']);
    expect(originalEnd).not.toHaveBeenCalled();
  });
});