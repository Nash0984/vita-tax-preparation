import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

const readMock = vi.hoisted(() => vi.fn());
vi.mock('../../server/identity/auth', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'u1', username: 'u1', role: 'vita_preparer', tenantId: 'tenant-a', productId: 'jawn_vita_efile_diy' };
    req.tenant = { tenantId: 'tenant-a', source: 'user' } as never;
    next();
  },
}));
vi.mock('../../server/tax/taxScreenerAuthority.reader', () => ({
  databaseTaxScreenerAuthorityReader: { read: readMock },
}));

import taxScreenerParamsRoutes, { TaxScreenerQuerySchema } from '../../server/tax/taxScreenerParams.routes';

describe('VITA tax-screener runtime route contract', () => {
  it('requires a tax year and normalizes the jurisdiction', () => {
    expect(
      TaxScreenerQuerySchema.safeParse({
        taxYear: '2024',
        jurisdictionCode: 'md',
      }).data,
    ).toMatchObject({ taxYear: 2024, jurisdictionCode: 'MD' });
    expect(TaxScreenerQuerySchema.safeParse({}).success).toBe(false);
  });

  it('does not accept caller-supplied authority values', () => {
    expect(
      TaxScreenerQuerySchema.safeParse({
        taxYear: '2024',
        fplBySize: { 1: 1 },
      }).success,
    ).toBe(false);
  });

  it('forwards unexpected database errors to next(error)', async () => {
    readMock.mockRejectedValueOnce(new Error('db connection lost'));
    const captured: unknown[] = [];
    const app = express();
    app.use('/api/tax', taxScreenerParamsRoutes);
    app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      captured.push(err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR' } });
    });

    const response = await request(app).get('/api/tax/screener-params?taxYear=2025');
    expect(response.status).toBe(500);
    expect(captured).toHaveLength(1);
    expect((captured[0] as Error).message).toBe('db connection lost');
  });
});