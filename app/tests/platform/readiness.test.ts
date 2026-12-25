import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});

import { READINESS_TIMEOUT_MS, createReadinessHandler } from '../../server/platform/readiness';

const HTTP_OK = 200;
const HTTP_UNAVAILABLE = 503;
const SHORT_TIMEOUT_MS = 20;

const never = (): Promise<unknown> => new Promise(() => undefined);
const secretError = () => Promise.reject(Object.assign(new Error('password=hunter2 host=db.internal'), { code: 'ECONNREFUSED' }));

const rows: ReadonlyArray<{ name: string; query: () => Promise<unknown>; status: number; body: { status: string } }> = [
  { name: 'select 1 succeeds', query: () => Promise.resolve({ rows: [{ '?column?': 1 }] }), status: HTTP_OK, body: { status: 'ok' } },
  { name: 'connection refused', query: secretError, status: HTTP_UNAVAILABLE, body: { status: 'degraded' } },
  { name: 'query never returns', query: never, status: HTTP_UNAVAILABLE, body: { status: 'degraded' } },
  { name: 'query throws synchronously', query: () => { throw new Error('no pool'); }, status: HTTP_UNAVAILABLE, body: { status: 'degraded' } },
];

const appWith = (query: () => Promise<unknown>) => {
  const app = express();
  app.get('/api/health/ready', createReadinessHandler(query, SHORT_TIMEOUT_MS));
  return app;
};

describe('GET /api/health/ready', () => {
  rows.forEach(row => {
    it(`${row.name} returns ${row.status} ${row.body.status}`, async () => {
      const res = await request(appWith(row.query)).get('/api/health/ready');
      expect(res.status).toBe(row.status);
      expect(res.body).toEqual(row.body);
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|db\.internal|ECONNREFUSED|no pool/);
    });
  });

  it('uses a 3 second limit by default', () => {
    expect(READINESS_TIMEOUT_MS).toBe(3000);
  });

  it('is not cacheable, so a probe never reads a stale answer', async () => {
    const res = await request(appWith(() => Promise.resolve())).get('/api/health/ready');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
