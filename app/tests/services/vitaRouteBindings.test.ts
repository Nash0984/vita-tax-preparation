import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  COMMON_QUESTIONS,
  HELP_SEARCH_MAX_LENGTH,
} from '../../shared/helpQuestions';
import {
  createHelpSearchRouter,
  HELP_SEARCH_LIMIT,
} from '../../server/help/helpSearch.routes';
import {
  assertCompleteVitaRouteBindings,
  resolveArtifactBasePath,
  stripArtifactBasePath,
  VITA_API_ROUTE_AUTHORIZATION_BINDINGS,
} from '../../server/app';

describe('VITA API composition-root authorization bindings', () => {
  it('declares every protected route mount with a fail-closed auth guard', () => {
    expect(VITA_API_ROUTE_AUTHORIZATION_BINDINGS).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/api/intake',
          router: 'intakeRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/returns',
          router: 'returnsRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api',
          router: 'consentRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/efile',
          router: 'efileRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/admin',
          router: 'adminRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/admin',
          router: 'operationsRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/admin',
          router: 'vitaRulesRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/post-filing',
          router: 'postFilingRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/tax',
          router: 'taxpayerDocumentsRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/vita',
          router: 'taxpayerDocumentsRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/integrations/iee',
          router: 'ieeBenefitScreeningReferralRoutes',
          guard: 'requireAuth',
        }),
        expect.objectContaining({
          path: '/api/tax',
          router: 'taxScreenerParamsRoutes',
          guard: 'requireAuth',
        }),
      ]),
    );
    expect(
      VITA_API_ROUTE_AUTHORIZATION_BINDINGS.every(
        (binding) => binding.guard === 'requireAuth',
      ),
    ).toBe(true);
  });

  it('keeps public health and route-specific identity ceremonies out of the protected mounts', () => {
    const protectedPaths = VITA_API_ROUTE_AUTHORIZATION_BINDINGS.map(
      ({ path }) => path,
    );
    expect(protectedPaths).not.toContain('/api/health');
    expect(protectedPaths).not.toContain('/api/auth');
  });

  it('assigns each mounted route module exactly once per prefix', () => {
    const identities = VITA_API_ROUTE_AUTHORIZATION_BINDINGS.map(
      ({ path, router }) => `${path}:${router}`,
    );
    expect(new Set(identities).size).toBe(identities.length);
  });

  it('fails closed if a newly mounted protected router is not bound', () => {
    expect(() =>
      assertCompleteVitaRouteBindings({ intakeRoutes: {}, unboundRoutes: {} }, [
        { path: '/api/intake', router: 'intakeRoutes', guard: 'requireAuth' },
      ]),
    ).toThrow(/"missing":\["unboundRoutes"\]/);
  });

  it('rejects unknown routers and bindings outside protected API paths', () => {
    expect(() =>
      assertCompleteVitaRouteBindings({ intakeRoutes: {} }, [
        { path: '/api/intake', router: 'missingRoutes', guard: 'requireAuth' },
        { path: '/public', router: 'intakeRoutes', guard: 'requireAuth' },
      ]),
    ).toThrow(/"unknown":\["missingRoutes"\]/);
    expect(() =>
      assertCompleteVitaRouteBindings({ intakeRoutes: {} }, [
        { path: '/apix/intake', router: 'intakeRoutes', guard: 'requireAuth' },
      ]),
    ).toThrow(/"invalid"/);
  });
});

describe('VITA artifact base-path discovery', () => {
  it('normalizes the root mount and a safe nested mount', () => {
    expect(resolveArtifactBasePath(undefined)).toBe('');
    expect(resolveArtifactBasePath('/')).toBe('');
    expect(resolveArtifactBasePath('/jawn-vita-efile-diy/')).toBe(
      '/jawn-vita-efile-diy',
    );
  });

  it.each([
    'jawn-vita-efile-diy',
    '//jawn-vita-efile-diy',
    '/a/../b',
    '/a/%2f/b',
    '/a?b',
    '/a\\b',
  ])('rejects unsafe configured mount %s', (configuredPath) => {
    expect(() => resolveArtifactBasePath(configuredPath)).toThrow(
      'jawn_vita_efile_diy_base_path must be a safe absolute URL path',
    );
  });

  it('strips only complete mount segments and preserves query strings', () => {
    expect(stripArtifactBasePath('/mount/api/health?ready=1', '/mount')).toBe(
      '/api/health?ready=1',
    );
    expect(stripArtifactBasePath('/mount?ready=1', '/mount')).toBe('/?ready=1');
    expect(stripArtifactBasePath('/mountain/api/health', '/mount')).toBe(
      '/mountain/api/health',
    );
  });
});

describe('public help search (GET /api/vita/search)', () => {
  function helpApp() {
    const app = express();
    app.use('/api/vita', createHelpSearchRouter());
    return app;
  }

  it('rejects an empty or missing question', async () => {
    for (const path of [
      '/api/vita/search',
      '/api/vita/search?q=',
      '/api/vita/search?q=%20%20',
    ]) {
      const res = await request(helpApp()).get(path);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_INPUT',
        message: 'Type a question to search.',
      });
    }
  });

  it('rejects a repeated q and a question over the length limit', async () => {
    const repeated = await request(helpApp()).get('/api/vita/search?q=a&q=b');
    expect(repeated.status).toBe(400);
    expect(repeated.body.error.message).toBe('Type one question to search.');
    const tooLong = await request(helpApp())
      .get('/api/vita/search')
      .query({ q: 'refund '.repeat(HELP_SEARCH_MAX_LENGTH) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.message).toBe(
      `Use ${HELP_SEARCH_MAX_LENGTH} characters or fewer.`,
    );
  });

  it('returns only shared help questions in the shape the page reads', async () => {
    const res = await request(helpApp())
      .get('/api/vita/search')
      .query({ q: 'When will I get my refund?' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.results[0]).toEqual({
      id: 'refund-time',
      title: COMMON_QUESTIONS.find((q) => q.id === 'refund-time')?.title,
      summary: COMMON_QUESTIONS.find((q) => q.id === 'refund-time')?.summary,
      url: COMMON_QUESTIONS.find((q) => q.id === 'refund-time')?.url,
    });
    for (const result of res.body.results) {
      expect(Object.keys(result).sort()).toEqual([
        'id',
        'summary',
        'title',
        'url',
      ]);
      expect(COMMON_QUESTIONS.map((q) => q.id)).toContain(result.id);
    }
    const none = await request(helpApp()).get('/api/vita/search?q=zebra');
    expect(none.body).toEqual({ results: [] });
  });

  it('limits each client to HELP_SEARCH_LIMIT searches per window', async () => {
    const app = helpApp();
    for (let i = 0; i < HELP_SEARCH_LIMIT; i += 1) {
      expect((await request(app).get('/api/vita/search?q=refund')).status).toBe(
        200,
      );
    }
    const limited = await request(app).get('/api/vita/search?q=refund');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeDefined();
    // A new app has its own store, so tests and app instances do not share counts.
    expect(
      (await request(helpApp()).get('/api/vita/search?q=refund')).status,
    ).toBe(200);
  });
});
