import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type User = { id: string; role: string; username: string };
let currentUser: User | null = null;
/** Why the taxpayer may not sign yet (the reviewer has not advised them), or null. */
const adviceProblem: { value: string | null } = { value: null };

vi.mock('../../server/identity/auth', () => ({
  requireAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!currentUser) return res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
    (req as unknown as { user: User }).user = currentUser;
    (req as unknown as { tenant: { tenantId: string } }).tenant = { tenantId: 't1' };
    next();
  },
}));
vi.mock('../../server/identity/rbac', () => ({
  requireRole:
    (...roles: string[]) =>
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!currentUser) return res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
      if (!roles.includes(currentUser.role)) return res.status(403).json({ error: { code: 'FORBIDDEN' } });
      next();
    },
}));
vi.mock('../../server/compliance/audit', () => ({
  audit: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
  deriveIntegrityKey: () => Buffer.alloc(32, 1),
}));
vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});

import { createForm8879Router, type Form8879Runtime } from '../../server/vita/ceremony/form8879.routes';
import { createForm8879Service } from '../../server/vita/ceremony/form8879';
import { makeDeps, practiceReturn } from './ceremonyFakes';

const PIN = 12345;
const TAXPAYER: User = { id: 'taxpayer-1', role: 'taxpayer', username: 'practice.taxpayer' };
const COORDINATOR: User = { id: 'coordinator-1', role: 'vita_site_coordinator', username: 'practice.coordinator' };
const PREPARER: User = { id: 'preparer-1', role: 'vita_preparer', username: 'practice.preparer' };
const OTHER_TAXPAYER: User = { id: 'taxpayer-2', role: 'taxpayer', username: 'other.taxpayer' };
const SPOUSE: User = { id: 'spouse-1', role: 'taxpayer', username: 'practice.spouse' };

function build(options: { notConfigured?: boolean } = {}) {
  const { deps, store, signatures } = makeDeps();
  store.returns.set('ret-1', practiceReturn({ id: 'ret-1', tenantId: 't1', userId: 'taxpayer-1' }));
  store.returns.set('ret-j', practiceReturn({ id: 'ret-j', tenantId: 't1', userId: 'taxpayer-1', spouseUserId: 'spouse-1', filingStatus: 'married_joint' }));
  const service = createForm8879Service(deps);
  const runtime: () => Promise<Form8879Runtime> = async () => {
    if (options.notConfigured) {
      throw Object.assign(new Error('Form 8879 signing is not set up on this server yet.'), {
        status: 503,
        code: 'FORM_8879_NOT_CONFIGURED',
        expose: true,
      });
    }
    return {
      service,
      recordTaxpayerSignature: async (input) => {
        if (!input.consentAccepted || !input.typedName.trim()) return { signed: false, reason: 'Consent or name missing.' };
        const request = signatures.requests.get(input.requestId);
        if (!request || request.signerId !== input.signerId) return { signed: false, reason: 'Signer does not match the request.' };
        signatures.sign(input.requestId, input.typedName.trim(), input.consentText);
        return { signed: true };
      },
    };
  };
  const authorize = (async (ctx: { userId: string; role: string; tenantId: string }, returnId: string, opts: { allowTaxpayerOwner?: boolean; allowSpouse?: boolean; roles?: string[] }) => {
    const ret = store.returns.get(returnId);
    if (!ret || ret.tenantId !== ctx.tenantId) throw Object.assign(new Error('Return not found'), { status: 404, code: 'NOT_FOUND', expose: true });
    if (ctx.role === 'taxpayer') {
      const isSpouse = opts.allowSpouse === true && !!ret.spouseUserId && ret.spouseUserId === ctx.userId;
      if (!isSpouse && (opts.allowTaxpayerOwner === false || ret.userId !== ctx.userId)) {
        throw Object.assign(new Error('Return not found'), { status: 404, code: 'NOT_FOUND', expose: true });
      }
    } else if (!(opts.roles ?? []).includes(ctx.role)) {
      throw Object.assign(new Error('Forbidden'), { status: 403, code: 'FORBIDDEN', expose: true });
    }
    return { ...ret, taxpayerUserId: ret.userId, spouseUserId: ret.spouseUserId ?? null } as never;
  }) as never;
  const app = express();
  app.use(express.json());
  app.use('/api/form8879', createForm8879Router({ runtime, authorize, adviceProblem: async () => adviceProblem.value }));
  app.use((err: { status?: number; code?: string; message: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: { code: err.code ?? 'INTERNAL', message: err.status ? err.message : 'internal' } });
  });
  return { app, store, signatures };
}

const as = (user: User | null) => {
  currentUser = user;
};

beforeEach(() => {
  as(null);
  adviceProblem.value = null;
});

const openSigning = (app: express.Express) => request(app).post('/api/form8879/ret-1/signature-request');
const sign = (app: express.Express, body: Record<string, unknown> = { typedName: 'Practice Taxpayer', consentAccepted: true }) =>
  request(app).post('/api/form8879/ret-1/sign').send(body);
const attest = (app: express.Express, body: Record<string, unknown> = { eroPin: PIN }) =>
  request(app).post('/api/form8879/ret-1/ero-attest').send(body);

describe('Form 8879 ceremony routes', () => {
  it('runs the whole ceremony: open, taxpayer signs, ERO attests, and the PIN is never returned', async () => {
    const { app, store } = build();
    as(TAXPAYER);
    const opened = await openSigning(app);
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    expect(opened.body.consentText).toMatch(/penalties of perjury/);
    expect((await request(app).get('/api/form8879/ret-1')).body.form8879.status).toBe('pending_taxpayer');

    const signed = await sign(app);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.form8879.status).toBe('pending_ero');
    expect(signed.body.form8879.taxpayerSigned).toBe(true);

    as(COORDINATOR);
    const attested = await attest(app);
    expect(attested.status, JSON.stringify(attested.body)).toBe(201);
    expect(attested.body.form8879.status).toBe('complete');
    expect(attested.body.form8879.eroAttested).toBe(true);
    expect(JSON.stringify(attested.body)).not.toContain(String(PIN));
    const stored = store.attestations.get('ret-1')!;
    expect(JSON.stringify(stored.eroPinEncrypted)).not.toContain(String(PIN));
    expect((await request(app).get('/api/form8879/ret-1')).body.form8879.status).toBe('complete');
  });

  it('staff can open the signing step too', async () => {
    const { app } = build();
    as(PREPARER);
    expect((await openSigning(app)).status).toBe(201);
  });

  const badSigns: ReadonlyArray<{ name: string; body: Record<string, unknown> }> = [
    { name: 'no consent', body: { typedName: 'Practice Taxpayer' } },
    { name: 'consent false', body: { typedName: 'Practice Taxpayer', consentAccepted: false } },
    { name: 'a blank typed name', body: { typedName: '   ', consentAccepted: true } },
    { name: 'a client supplied declaration text', body: { typedName: 'Practice Taxpayer', consentAccepted: true, consentText: 'I agree to nothing' } },
  ];
  badSigns.forEach(row => {
    it(`signing with ${row.name} is refused and nothing is recorded`, async () => {
      const { app } = build();
      as(TAXPAYER);
      await openSigning(app);
      const res = await sign(app, row.body);
      expect(res.status).toBe(400);
      expect((await request(app).get('/api/form8879/ret-1')).body.form8879.taxpayerSigned).toBe(false);
    });
  });

  const badPins: ReadonlyArray<{ name: string; pin: unknown }> = [
    { name: 'four digits', pin: 1234 },
    { name: 'six digits', pin: 123456 },
    { name: 'a decimal', pin: 12345.5 },
    { name: 'a string', pin: '12345' },
    { name: 'a negative number', pin: -12345 },
  ];
  badPins.forEach(row => {
    it(`an ERO PIN of ${row.name} is refused and not echoed`, async () => {
      const { app } = build();
      as(TAXPAYER);
      await openSigning(app);
      await sign(app);
      as(COORDINATOR);
      const res = await attest(app, { eroPin: row.pin });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain(String(row.pin));
    });
  });

  it('the ERO cannot attest before the taxpayer has signed', async () => {
    const { app } = build();
    as(TAXPAYER);
    await openSigning(app);
    as(COORDINATOR);
    const res = await attest(app);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('FORM_8879_REFUSED');
  });

  it('signing is refused before the signing step is opened', async () => {
    const { app } = build();
    as(TAXPAYER);
    const res = await sign(app);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/not been opened/);
  });

  it('the roles: a preparer and a taxpayer cannot attest, a coordinator cannot sign', async () => {
    const { app } = build();
    as(TAXPAYER);
    await openSigning(app);
    await sign(app);
    as(PREPARER);
    expect((await attest(app)).status).toBe(403);
    as(TAXPAYER);
    expect((await attest(app)).status).toBe(403);
    as(COORDINATOR);
    expect((await sign(app)).status).toBe(403);
  });

  it('the ERO cannot be the taxpayer on the return (separation of duties)', async () => {
    const { app } = build();
    as(TAXPAYER);
    await openSigning(app);
    await sign(app);
    // An administrator who is also the taxpayer account on the return.
    as({ id: 'taxpayer-1', role: 'admin', username: 'practice.taxpayer' });
    const res = await attest(app);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/Separation of duties/);
  });

  it('another taxpayer cannot read, open or sign this return, and gets 404', async () => {
    const { app } = build();
    as(OTHER_TAXPAYER);
    expect((await request(app).get('/api/form8879/ret-1')).status).toBe(404);
    expect((await openSigning(app)).status).toBe(404);
    expect((await sign(app)).status).toBe(404);
  });

  it('a second ERO attestation after completion is refused', async () => {
    const { app } = build();
    as(TAXPAYER);
    await openSigning(app);
    await sign(app);
    as(COORDINATOR);
    expect((await attest(app)).status).toBe(201);
    const again = await attest(app);
    expect(again.status).toBe(422);
    expect(again.body.error.message).toMatch(/already complete/);
  });

  it('an anonymous caller gets 401', async () => {
    const { app } = build();
    expect((await request(app).get('/api/form8879/ret-1')).status).toBe(401);
  });

  it('answers 503 FORM_8879_NOT_CONFIGURED when the deployment has no PIN key, and stores nothing', async () => {
    const { app, store } = build({ notConfigured: true });
    as(TAXPAYER);
    const res = await openSigning(app);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('FORM_8879_NOT_CONFIGURED');
    expect(store.attestations.size).toBe(0);
  });
});

describe('Form 8879 ceremony routes, joint return', () => {
  const J = '/api/form8879/ret-j';

  it('needs the spouse before the ERO can attest, then completes', async () => {
    const { app } = build();
    as(TAXPAYER);
    expect((await request(app).post(`${J}/signature-request`)).status).toBe(201);
    expect((await request(app).post(`${J}/sign`).send({ typedName: 'Practice Taxpayer', consentAccepted: true })).status).toBe(200);
    const status = await request(app).get(J);
    expect(status.body.viewer).toBe('taxpayer');
    expect(status.body.form8879).toMatchObject({ spouseRequired: true, taxpayerSigned: true, spouseSigned: false, status: 'pending_taxpayer' });

    as(COORDINATOR);
    const early = await request(app).post(`${J}/ero-attest`).send({ eroPin: PIN });
    expect(early.status).toBe(422);
    expect(early.body.error.message).toMatch(/spouse/i);

    as(SPOUSE);
    const spouseView = await request(app).get(J);
    expect(spouseView.status).toBe(200);
    expect(spouseView.body.viewer).toBe('spouse');
    const opened = await request(app).post(`${J}/spouse-signature-request`);
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    expect(opened.body.consentText).toMatch(/penalties of perjury/);
    const signed = await request(app).post(`${J}/spouse-sign`).send({ typedName: 'Practice Spouse', consentAccepted: true });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.form8879).toMatchObject({ spouseSigned: true, status: 'pending_ero', spouseTypedName: 'Practice Spouse' });

    as(COORDINATOR);
    const attested = await request(app).post(`${J}/ero-attest`).send({ eroPin: PIN });
    expect(attested.status, JSON.stringify(attested.body)).toBe(201);
    expect(attested.body.form8879.status).toBe('complete');
    expect(JSON.stringify(attested.body)).not.toContain(String(PIN));
  });

  it('only the linked spouse may sign as the spouse, and the owner and others are told 404', async () => {
    const { app } = build();
    as(PREPARER);
    expect((await request(app).post(`${J}/spouse-signature-request`)).status).toBe(201);
    for (const user of [TAXPAYER, OTHER_TAXPAYER]) {
      as(user);
      expect((await request(app).post(`${J}/spouse-sign`).send({ typedName: 'X Y', consentAccepted: true })).status).toBe(404);
    }
    as(OTHER_TAXPAYER);
    expect((await request(app).get(J)).status).toBe(404);
    as(COORDINATOR);
    expect((await request(app).post(`${J}/spouse-sign`).send({ typedName: 'X Y', consentAccepted: true })).status).toBe(403);
  });

  it('refuses spouse signing before it is opened, with a bad body, and on a single filer', async () => {
    const { app } = build();
    as(SPOUSE);
    const early = await request(app).post(`${J}/spouse-sign`).send({ typedName: 'Practice Spouse', consentAccepted: true });
    expect(early.status).toBe(422);
    expect(early.body.error.message).toMatch(/not been opened/);
    expect((await request(app).post(`${J}/spouse-sign`).send({ typedName: 'Practice Spouse' })).status).toBe(400);
    as(PREPARER);
    const single = await request(app).post('/api/form8879/ret-1/spouse-signature-request');
    expect(single.status).toBe(422);
    expect(single.body.error.code).toBe('FORM_8879_REFUSED');
  });
});

describe('Form 8879 signing waits for the reviewer\'s advice', () => {
  it('refuses to sign before the taxpayer was advised, and signs after', async () => {
    const { app } = build();
    as(TAXPAYER);
    await openSigning(app);
    adviceProblem.value = 'taxpayer_advice';
    const refused = await sign(app);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('ADVICE_REQUIRED');
    expect((await request(app).get('/api/form8879/ret-1')).body.form8879.taxpayerSigned).toBe(false);
    adviceProblem.value = null;
    expect((await sign(app)).status).toBe(200);
  });

  it('the spouse waits for the advice too', async () => {
    const { app } = build();
    as(PREPARER);
    await request(app).post('/api/form8879/ret-j/spouse-signature-request');
    as(SPOUSE);
    adviceProblem.value = 'taxpayer_advice';
    const refused = await request(app).post('/api/form8879/ret-j/spouse-sign').send({ typedName: 'Practice Spouse', consentAccepted: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('ADVICE_REQUIRED');
    adviceProblem.value = null;
    expect((await request(app).post('/api/form8879/ret-j/spouse-sign').send({ typedName: 'Practice Spouse', consentAccepted: true })).status).toBe(200);
  });
});

describe('Form 8879 production runtime without a PIN key', () => {
  it('answers 503 and says signing is not set up', async () => {
    const saved = { id: process.env.VITA_PIN_KEY_ID, key: process.env.VITA_PIN_KEY };
    delete process.env.VITA_PIN_KEY_ID;
    delete process.env.VITA_PIN_KEY;
    try {
      const app = express();
      app.use(express.json());
      // The real runtime with a stand-in authorizer. With the real one the test never got past the
      // database lookup, so it passed on any 500.
      const authorize = (async () => ({ id: 'ret-1', tenantId: 't1', taxpayerUserId: TAXPAYER.id })) as never;
      app.use('/api/form8879', createForm8879Router({ authorize }));
      app.use((err: { status?: number; code?: string; message: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        res.status(err.status ?? 500).json({ error: { code: err.code ?? 'INTERNAL', message: err.status ? err.message : 'internal' } });
      });
      as(TAXPAYER);
      const res = await request(app).get('/api/form8879/ret-1');
      expect(res.status, JSON.stringify(res.body)).toBe(503);
      expect(res.body.error).toMatchObject({ code: 'FORM_8879_NOT_CONFIGURED', message: expect.stringMatching(/not set up/) });
    } finally {
      if (saved.id !== undefined) process.env.VITA_PIN_KEY_ID = saved.id;
      if (saved.key !== undefined) process.env.VITA_PIN_KEY = saved.key;
    }
  });
});
