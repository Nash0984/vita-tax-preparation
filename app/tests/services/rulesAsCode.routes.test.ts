import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const recordAuditMock = vi.hoisted(() => vi.fn(async () => ({ id: 'audit-1' })));
const recordRequiredDenialAuditMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('../../server/compliance/audit', () => ({
  audit: (action: string, resourceType?: string) => (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.on('finish', () => {
      const outcome = res.statusCode >= 500 ? 'failure' : res.statusCode >= 400 ? 'denied' : 'success';
      if (outcome === 'success') {
        void recordAuditMock({ action, resourceType, outcome, path: req.path });
      } else {
        void recordRequiredDenialAuditMock(req, { action, resourceType, outcome, path: req.path });
      }
    });
    next();
  },
}));

vi.mock('../../server/identity/rbac', () => ({
  requireRole: () => (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => {
    req.user = {
      id: 'coord-1',
      username: 'coord',
      role: 'vita_site_coordinator',
      tenantId: 'tenant-a',
      productId: 'jawn_vita_efile_diy',
    };
    req.tenant = { tenantId: 'tenant-a', source: 'user' } as never;
    next();
  },
}));

import rulesAsCodeRoutes from '../../server/tax/rulesAsCode.routes';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', rulesAsCodeRoutes);
  app.use((err: Error & { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.statusCode ?? 500).json({ error: { code: err.code ?? 'INTERNAL_ERROR', message: err.message } });
  });
  return app;
}

describe('rulesAsCode routes hardening', () => {
  beforeEach(() => {
    recordAuditMock.mockClear();
    recordRequiredDenialAuditMock.mockClear();
    process.env.JAWN_API_RULES_CONTRACT_URL = 'https://rules.example.gov';
    process.env.JAWN_API_RULES_CONTRACT_TOKEN = 'test-token';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.JAWN_API_RULES_CONTRACT_URL;
    delete process.env.JAWN_API_RULES_CONTRACT_TOKEN;
  });

  it.each(['../secret', 'id?x=1', 'id#frag', '%2e%2e%2fsecret', 'bad/id'])(
    'rejects invalid draft id %j with 400 and never fetches upstream',
    async (badId) => {
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const encoded = encodeURIComponent(badId);

      const submitRes = await request(buildApp()).post(`/api/admin/rules/drafts/${encoded}/submit-review`);
      const reviewRes = await request(buildApp()).post(`/api/admin/rules/drafts/${encoded}/review`).send({ decision: 'approve' });

      expect(submitRes.status).toBe(400);
      expect(submitRes.body.error.code).toBe('INVALID_DRAFT_ID');
      expect(reviewRes.status).toBe(400);
      expect(reviewRes.body.error.code).toBe('INVALID_DRAFT_ID');
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it('uses redirect: manual and rejects 3xx upstream responses with 502', async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }));
    vi.stubGlobal('fetch', fetchSpy);

    const res = await request(buildApp()).post('/api/admin/rules/drafts/draft-123/submit-review');

    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('RULES_CONTRACT_REDIRECT_REJECTED');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('audits all three POST routes', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const app = buildApp();

    await request(app).post('/api/admin/rules/drafts').send({ ruleType: 'federal_income_tax' }).expect(200);
    await request(app).post('/api/admin/rules/drafts/draft-123/submit-review').expect(200);
    await request(app).post('/api/admin/rules/drafts/draft-123/review').send({ decision: 'approve' }).expect(200);

    const actions = recordAuditMock.mock.calls.map(([entry]) => (entry as { action: string }).action);
    expect(actions).toEqual([
      'VITA_RULES_DRAFT_CREATE',
      'VITA_RULES_DRAFT_SUBMIT',
      'VITA_RULES_DRAFT_REVIEW',
    ]);
  });

  it('rejects non-HTTPS upstream rules URL outside localhost', async () => {
    process.env.JAWN_API_RULES_CONTRACT_URL = 'http://rules.example.gov';
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const res = await request(buildApp()).get('/api/admin/rules/drafts');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('RULES_CONTRACT_INSECURE_URL');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
