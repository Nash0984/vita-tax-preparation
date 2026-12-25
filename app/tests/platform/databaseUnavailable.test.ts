import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});

import { errorHandler, type HttpError } from '../../server/platform/errorHandler';
import { isDatabaseUnavailableError, DatabaseUnavailableError } from '../../server/platform/databaseUnavailable';
import { getPool } from '../../server/platform/db';

const HTTP_UNAVAILABLE = 503;
const HTTP_CONFLICT = 409;
const HTTP_SERVER_ERROR = 500;
const HTTP_BAD_REQUEST = 400;

const withCode = (code: string, message = 'driver detail host=db.internal password=hunter2'): HttpError =>
  Object.assign(new Error(message), { code });

const rows: ReadonlyArray<{ name: string; error: () => unknown; status: number; code: string }> = [
  { name: 'connection refused', error: () => withCode('ECONNREFUSED'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'host not found', error: () => withCode('ENOTFOUND'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'connection timed out', error: () => withCode('ETIMEDOUT'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'server shutting down (57P01)', error: () => withCode('57P01'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'cannot connect now (57P03)', error: () => withCode('57P03'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'connection exception class 08', error: () => withCode('08006'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  {
    name: 'connection error wrapped as a cause by the query layer',
    error: () => Object.assign(new Error('Failed query'), { cause: withCode('ECONNREFUSED') }),
    status: HTTP_UNAVAILABLE,
    code: 'DATABASE_UNAVAILABLE',
  },
  { name: 'connection reset (ECONNRESET)', error: () => withCode('ECONNRESET'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'host unreachable (EHOSTUNREACH)', error: () => withCode('EHOSTUNREACH'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'broken pipe (EPIPE)', error: () => withCode('EPIPE'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'too many connections (53300)', error: () => withCode('53300'), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  {
    name: 'pool message: Connection terminated unexpectedly',
    error: () => new Error('Connection terminated unexpectedly'),
    status: HTTP_UNAVAILABLE,
    code: 'DATABASE_UNAVAILABLE',
  },
  {
    name: 'pool message: timeout exceeded when trying to connect',
    error: () => new Error('timeout exceeded when trying to connect'),
    status: HTTP_UNAVAILABLE,
    code: 'DATABASE_UNAVAILABLE',
  },
  {
    name: 'pool message wrapped as a cause',
    error: () => Object.assign(new Error('Failed query'), { cause: new Error('Connection terminated unexpectedly') }),
    status: HTTP_UNAVAILABLE,
    code: 'DATABASE_UNAVAILABLE',
  },
  { name: 'missing database settings', error: () => new DatabaseUnavailableError(), status: HTTP_UNAVAILABLE, code: 'DATABASE_UNAVAILABLE' },
  { name: 'unique violation stays 409', error: () => withCode('23505'), status: HTTP_CONFLICT, code: 'CONFLICT' },
  { name: 'syntax error stays 500', error: () => withCode('42601'), status: HTTP_SERVER_ERROR, code: '42601' },
  { name: 'unrelated message that only mentions a timeout stays 500', error: () => new Error('request timeout exceeded'), status: HTTP_SERVER_ERROR, code: 'INTERNAL_ERROR' },
  { name: 'plain error stays 500', error: () => new Error('boom'), status: HTTP_SERVER_ERROR, code: 'INTERNAL_ERROR' },
  {
    name: 'explicit 400 stays 400',
    error: () => Object.assign(new Error('bad'), { status: HTTP_BAD_REQUEST, code: 'BAD' }),
    status: HTTP_BAD_REQUEST,
    code: 'BAD',
  },
];

function appThrowing(error: unknown): express.Express {
  const app = express();
  app.get('/boom', (_req, _res, next) => next(error));
  app.use(errorHandler);
  return app;
}

describe('database unavailable maps to 503', () => {
  rows.forEach(row => {
    it(`${row.name} returns ${row.status} ${row.code}`, async () => {
      const res = await request(appThrowing(row.error())).get('/boom');
      expect(res.status).toBe(row.status);
      expect(res.body.error.code).toBe(row.code);
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|db\.internal/);
    });
  });

  it('503 tells the caller when to retry and never echoes driver detail', async () => {
    const res = await request(appThrowing(withCode('ECONNREFUSED'))).get('/boom');
    expect(res.headers['retry-after']).toBeDefined();
    expect(res.body.error.message).toBe('The database is not available. Try again shortly.');
  });

  it('isDatabaseUnavailableError recognises a nested connection error and rejects others', () => {
    expect(isDatabaseUnavailableError(Object.assign(new Error('x'), { cause: withCode('ENOTFOUND') }))).toBe(true);
    expect(isDatabaseUnavailableError(withCode('23505'))).toBe(false);
    expect(isDatabaseUnavailableError(null)).toBe(false);
    expect(isDatabaseUnavailableError('ECONNREFUSED')).toBe(false);
  });
});

describe('getPool without database settings', () => {
  const saved = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('JAWN_VITA_EFILE_DIY_DB_')));
  afterEach(() => Object.assign(process.env, saved));

  it('throws DatabaseUnavailableError, not a bare Error', () => {
    Object.keys(saved).forEach(k => delete process.env[k]);
    expect(() => getPool()).toThrow(DatabaseUnavailableError);
  });
});
