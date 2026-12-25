import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let user: { id: string; role: string; tenantId: string } | null = null;
vi.mock('../../server/identity/auth', () => ({
  requireAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
    (req as unknown as { user: unknown }).user = user;
    (req as unknown as { tenant: unknown }).tenant = { tenantId: user.tenantId };
    next();
  },
}));
vi.mock('../../server/identity/rbac', () => ({
  requireRole:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) =>
      roles.includes((req as unknown as { user: { role: string } }).user.role)
        ? next()
        : res.status(403).json({ error: { code: 'FORBIDDEN' } }),
}));
const audits: Record<string, unknown>[] = [];
vi.mock('../../server/compliance/audit', () => ({
  recordRequiredAudit: async (input: Record<string, unknown>) => {
    audits.push(input);
  },
}));
vi.mock('../../server/platform/db', () => ({ db: {} }));
vi.mock('../../server/vita/ceremony/pgAdapters', () => ({ retainUntilEndOfNextYear: () => new Date() }));
vi.mock('../../server/vita/carryforward/pgStore', () => ({ createPgCarryforwardStore: () => ({}) }));

import { createCarryforwardRouter, type PriorYearSummary } from '../../server/vita/carryforward/carryforward.routes';
import { createBlindIndexKeyring } from '../../server/vita/carryforward/blindIndexKeys';
import { createCarryforwardService, type LookupRow, type IndexRow } from '../../server/vita/carryforward/carryforward.service';

const SSN = '900-70-1234';
const indexes: IndexRow[] = [];
const lookups: LookupRow[] = [];
let n = 0;
const service = createCarryforwardService({
  keys: createBlindIndexKeyring({ currentKeyId: 'k1', keys: new Map([['k1', Buffer.alloc(32, 1)]]) }),
  now: () => new Date('2026-02-01T12:00:00Z'),
  newId: () => `id${n++}`,
  retainUntil: () => new Date('2026-12-31T00:00:00Z'),
  maxLookups: 2,
  store: {
    async upsertIndex(row) {
      indexes.push(row);
    },
    async findMatches({ tenantId, taxYear, candidates }) {
      return indexes
        .filter((r) => r.tenantId === tenantId && r.taxYear === taxYear && candidates.some((c) => c.blindIndex === r.blindIndex))
        .map((r) => r.sessionId);
    },
    async countLookups({ actorId }) {
      return lookups.filter((l) => l.actorId === actorId).length;
    },
    async recordLookup(row) {
      lookups.push(row);
    },
    async hasRecentMatch({ actorId, sessionId }) {
      return lookups.some((l) => l.actorId === actorId && l.matchedSessionId === sessionId);
    },
  },
});

const summary: PriorYearSummary = {
  sessionId: 'sess-2024',
  taxYear: 2024,
  firstName: 'Pat',
  lastName: 'Example',
  filingStatus: 'single',
  dependents: 0,
  income: { wages: 1000, interest: 0, otherIncome: 0 },
};
let serviceOn = true;
const app = express();
app.use(express.json());
app.use(
  '/api/carryforward',
  createCarryforwardRouter({
    getService: () => (serviceOn ? service : null),
    sessionExists: async (_t, id) => (id === 'sess-2024' || id === 'sess-new' ? { taxYear: id === 'sess-new' ? 2025 : 2024 } : null),
    loadPriorSummary: async (_t, id) => (id === 'sess-2024' ? summary : null),
  }),
);
app.use((err: Error & { statusCode?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(err.statusCode ?? 500).json({ error: { code: 'ERR', message: err.message } });
});

beforeEach(() => {
  user = { id: 'prep-1', role: 'vita_preparer', tenantId: 'site-a' };
  serviceOn = true;
  indexes.length = 0;
  lookups.length = 0;
  audits.length = 0;
});
const index = (id: string, ssn = SSN) => request(app).put(`/api/carryforward/sessions/${id}/ssn-index`).send({ ssn });
const lookup = (ssn = SSN, taxYear = 2025) => request(app).post('/api/carryforward/lookup').send({ ssn, taxYear });

describe('access', () => {
  it.each(['taxpayer', 'vita_quality_reviewer'])('refuses %s on every route', async (role) => {
    user = { id: 'u', role, tenantId: 'site-a' };
    expect((await index('sess-2024')).status).toBe(403);
    expect((await lookup()).status).toBe(403);
    expect((await request(app).get('/api/carryforward/prior/sess-2024')).status).toBe(403);
  });

  it('refuses an unauthenticated caller', async () => {
    user = null;
    expect((await lookup()).status).toBe(401);
  });

  it('answers 503 on every route when keys are not set up', async () => {
    serviceOn = false;
    expect((await index('sess-2024')).status).toBe(503);
    expect((await lookup()).status).toBe(503);
    expect((await request(app).get('/api/carryforward/prior/sess-2024')).status).toBe(503);
  });
});

describe('index, lookup and read', () => {
  it('stores an index, matches it next year and reads prior data only after the match', async () => {
    expect((await index('sess-2024')).status).toBe(204);
    expect((await request(app).get('/api/carryforward/prior/sess-2024')).status).toBe(403);
    const found = await lookup();
    expect(found.body).toEqual({ match: true, priorSessionId: 'sess-2024' });
    const read = await request(app).get('/api/carryforward/prior/sess-2024');
    expect(read.status).toBe(200);
    expect(read.body.prior).toEqual(summary);
  });

  it('answers no match without a session reference', async () => {
    expect((await lookup('900-70-9999')).body).toEqual({ match: false });
  });

  it('refuses a malformed SSN and an unknown session', async () => {
    expect((await index('sess-2024', '123')).status).toBe(422);
    expect((await index('missing')).status).toBe(404);
    expect((await lookup('abc')).status).toBe(422);
    expect((await request(app).post('/api/carryforward/lookup').send({ ssn: SSN })).status).toBe(400);
    expect((await request(app).post('/api/carryforward/lookup').send({ ssn: SSN, taxYear: 2025, extra: 1 })).status).toBe(400);
  });

  it('answers 429 with Retry-After when the limit is reached', async () => {
    await lookup();
    await lookup();
    const limited = await lookup();
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('3600');
  });

  it('never returns or logs the SSN or an index value', async () => {
    const responses = [await index('sess-2024'), await lookup(), await request(app).get('/api/carryforward/prior/sess-2024')];
    const blind = indexes[0]!.blindIndex;
    const everything = JSON.stringify({ bodies: responses.map((r) => r.body), headers: responses.map((r) => r.headers), audits, lookups });
    expect(everything).not.toContain('900701234');
    expect(everything).not.toContain(SSN);
    expect(everything).not.toContain(blind);
  });

  it('audits the index, each lookup and each read', async () => {
    await index('sess-2024');
    await lookup();
    await lookup('900-70-9999');
    await request(app).get('/api/carryforward/prior/sess-2024');
    expect(audits.map((a) => a.action)).toEqual([
      'VITA_CARRYFORWARD_INDEX',
      'VITA_CARRYFORWARD_LOOKUP',
      'VITA_CARRYFORWARD_LOOKUP',
      'VITA_CARRYFORWARD_READ',
    ]);
    expect(audits[1]?.details).toEqual({ outcome: 'match' });
    expect(audits[2]?.details).toEqual({ outcome: 'no_match' });
  });
});
