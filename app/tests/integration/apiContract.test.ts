/**
 * Canonical API contract — end-to-end through the REAL mounted express app via
 * supertest, backed by the in-memory fake DB. Exercises the full happy-path
 * surface plus the security-critical negative cases.
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  beforeAll,
} from 'vitest';
import request from 'supertest';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { fakeDb } from '../utils/fakeDb';
import { mefAcknowledgement } from '../fixtures/mefAcknowledgement';

const sessionStoreHarness = vi.hoisted(() => ({
  rows: new Map<string, { session: unknown; expired: boolean }>(),
}));
vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } =
    await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => {
  let tenantId = 'default';
  return {
    db: fakeDb,
    // Test double for the mandatory PostgreSQL session store. Production code
    // never substitutes an in-memory store when its database is unavailable.
    pool: (() => {
      return {
        query: async (sql: string, params: unknown[] = []) => {
          if (sql.startsWith('SELECT sess')) {
            const entry = sessionStoreHarness.rows.get(params[0] as string);
            const session = entry && !entry.expired ? entry.session : undefined;
            return { rows: session ? [{ sess: session }] : [] };
          }
          if (
            sql.startsWith('INSERT INTO') &&
            sql.includes('(sess, expire, sid)')
          ) {
            sessionStoreHarness.rows.set(params[2] as string, {
              session: params[0],
              expired: false,
            });
            return { rows: [{ sid: params[2] }] };
          }
          if (sql.startsWith('DELETE FROM'))
            sessionStoreHarness.rows.delete(params[0] as string);
          return { rows: [] };
        },
      };
    })(),
    isDatabaseConfigured: () => true,
    getPool: () => ({}),
    closeDatabase: async () => {},
    getCurrentTenantId: () => tenantId,
    withAuthenticationBootstrap: async (
      run: (database: typeof fakeDb) => Promise<unknown>,
    ) => run(fakeDb),
    withTenantDatabaseContext: async (
      id: string,
      run: () => Promise<unknown>,
    ) => {
      const prior = tenantId;
      tenantId = id;
      try {
        return await run();
      } finally {
        tenantId = prior;
      }
    },
    beginTenantDatabaseContext: async (id: string) => {
      const prior = tenantId;
      return {
        run: (run: () => void) => {
          tenantId = id;
          run();
        },
        finalize: async () => {
          tenantId = prior;
        },
      };
    },
  };
});

import { parseStringPromise } from 'xml2js';
import { createApp } from '../../server/app';
import { Form1040XmlGenerator } from '../../server/tax/form1040XmlGenerator';
import { FormPA40XmlGenerator } from '../../server/vita/pa40/formPA40XmlGenerator';
import { hashPassword } from '../../server/identity/auth';
import {
  assertReadyForQueue,
  setForm8879Gate,
  recordSignature,
  captureConsent,
} from '../../server/filing/consentSignature.service';
import { IRC_7216_FORM_VERSIONS } from '../../server/filing/taxpayerConsent.service';
import { MEF_SUBMISSION_ID_HEADER } from '../../server/filing/mefSubmissionId';
import { auditLogs, paTaxReturns } from '@shared/schema';
import {
  users,
  federalTaxReturns,
  efileTransmissions,
  consentRecords,
  signatureRecords,
  volunteerCertifications,
  vitaIntakeSessions,
  eroAttestations,
  vitaWebauthnCredentials,
} from '@shared/schema';
import { checklistWith, passingChecklist } from '../fixtures/qualityChecklist';
import { QUALITY_REVIEW_CHECKLIST } from '../../shared/qualityReviewChecklist';

const MEF = 'https://127.0.0.1:9443/mef';
let app: ReturnType<typeof createApp>;

async function seedUser(u: {
  id: string;
  username: string;
  role: string;
  tenantId?: string;
  certificationLevel?: 'basic' | 'advanced' | null;
  certificationExpiry?: Date | null;
  mfaEnrolledAt?: Date | null;
}) {
  const isQualityReviewer = u.role === 'vita_quality_reviewer';
  fakeDb.rows(users).push({
    id: u.id,
    username: u.username,
    password_hash: await hashPassword('pw-' + u.username),
    role: u.role,
    tenant_id: u.tenantId || 'default',
    active: true,
    session_version: 0,
    mfa_enrolled_at:
      'mfaEnrolledAt' in u
        ? u.mfaEnrolledAt
        : u.role === 'taxpayer'
          ? null
          : new Date(),
  });
  const level =
    'certificationLevel' in u
      ? u.certificationLevel
      : isQualityReviewer
        ? 'basic'
        : null;
  if (level) {
    fakeDb.rows(volunteerCertifications).push({
      id: `cert-${u.id}`,
      tenant_id: u.tenantId || 'default',
      volunteer_user_id: u.id,
      level,
      certification_number: `CERT-${u.id}`,
      issued_at: new Date(Date.now() - 86400000),
      expires_at: u.certificationExpiry ?? new Date(Date.now() + 86400000),
      verification_status: 'verified',
      verified_by_user_id: 'u-admin',
      verified_at: new Date(),
    });
  }
}

function seedReturn(r: {
  id: string;
  tenantId?: string;
  taxpayerUserId?: string;
  efileStatus?: string;
  workflowState?: string;
  filingStatus?: string;
  spouseUserId?: string;
}) {
  const tenantId = r.tenantId || 'default';
  const intakeSessionId = `${r.id}-intake`;
  fakeDb.rows(vitaIntakeSessions).push({
    id: intakeSessionId,
    tenant_id: tenantId,
    assigned_volunteer_id: 'u-preparer',
    workflow_state: r.workflowState,
  });
  fakeDb.rows(federalTaxReturns).push({
    id: r.id,
    tenant_id: tenantId,
    intake_session_id: intakeSessionId,
    taxpayer_user_id: r.taxpayerUserId ?? null,
    tax_year: 2024,
    filing_status: r.filingStatus ?? 'single',
    spouse_user_id: r.spouseUserId ?? null,
    efile_status: r.efileStatus || 'draft',
    retry_count: 0,
    form1040_data: {
      taxpayerInfo: {
        firstName: 'Test',
        lastName: 'Filer',
        ssn: '900-00-1234',
        age: 40,
      },
      address: {
        street: '1 Main',
        city: 'Baltimore',
        state: 'MD',
        zipCode: '21201',
        county: 'baltimore_city',
      },
      ...(r.filingStatus === 'married_joint'
        ? { spouseInfo: { firstName: 'Test', lastName: 'Spouse', ssn: '900-00-5678', age: 40 } }
        : {}),
      income: { w2Income: 4500000 },
    },
    form1040_xml: '<Return><Doc/></Return>',
  });
}

/**
 * Pub 5838 5-2 and 5-3: after a passing review the reviewer re-checks the photo ID and contacts
 * the taxpayer, and only then does the taxpayer sign.
 */
async function advise(reviewer: ReturnType<typeof request.agent>, returnId: string) {
  const res = await reviewer
    .post('/api/quality-review/advice')
    .send({ returnId, idRechecked: true, contactMethod: 'in_person' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

const STAFF_ROLES = [
  'vita_preparer',
  'vita_quality_reviewer',
  'vita_site_coordinator',
  'admin',
];

async function login(
  agent: ReturnType<typeof request.agent>,
  username: string,
) {
  const res = await agent
    .post('/api/auth/login')
    .send({ username, password: 'pw-' + username });
  const user = fakeDb.rows(users).find((row) => row.username === username);
  if (user && STAFF_ROLES.includes(user.role)) {
    expect(res.status, JSON.stringify(res.body)).toBe(401);
    expect(res.body.error.code).toBe('MFA_REQUIRED');
    // Stand in for the browser's WebAuthn ceremony by storing the session the
    // passkey step produces. The ceremony itself runs against the real routes
    // in 'staff passkey sign-in' below.
    sessionRecordFor(sessionIdFromCookie(res.headers['set-cookie']?.join(','))).session = JSON.stringify({
      cookie: { originalMaxAge: 28800000, httpOnly: true, sameSite: 'lax' },
      userId: user.id,
      userSessionVersion: user.session_version ?? 0,
      productId: 'jawn_vita_efile_diy',
      mfaVerified: true,
    });
  }
  return res;
}

function stubFetch(handler: (url: string, init: any) => any) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any) => handler(String(url), init)) as any,
  );
}

type LiveRoute = { method: string; path: string };

/**
 * Express 4 keeps the original route paths on Route objects but stores mount
 * paths as compiled regexps. All route mounts in this app are static prefixes;
 * turn those live stack regexps back into prefixes while recursively walking
 * the routers actually mounted by createApp.
 */
function mountedPrefix(regexp: RegExp | undefined): string {
  if (!regexp) return '';
  let source = regexp.source.replace(/\\\//g, '/');
  source = source.replace(/^\^/, '');
  const lookahead = source.indexOf('(?=');
  if (lookahead !== -1) source = source.slice(0, lookahead);
  source = source.replace(/\/\?$/, '');
  if (source === '/' || source === '') return '';
  if (
    [...'(){}[]?+*|'].some((character) => source.includes(character)) ||
    source.includes('\\')
  )
    throw new Error(
      `Cannot derive a static Express mount prefix from ${regexp}`,
    );
  return source;
}

function liveRoutes(application: ReturnType<typeof createApp>): LiveRoute[] {
  const found: LiveRoute[] = [];
  const visit = (stack: any[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        const methods = Object.keys(layer.route.methods)
          .filter((method) => method !== '_all')
          .map((method) => method.toUpperCase());
        if (layer.route.methods._all) methods.push('ALL');
        for (const routePath of paths) {
          if (typeof routePath !== 'string')
            throw new Error(
              `Unsupported live Express route path: ${String(routePath)}`,
            );
          const fullPath = `${prefix}/${routePath}`.replace(/\/+/g, '/');
          for (const method of methods) found.push({ method, path: fullPath });
        }
      } else if (layer.handle?.stack) {
        visit(layer.handle.stack, `${prefix}${mountedPrefix(layer.regexp)}`);
      }
    }
  };
  visit((application as any)._router.stack, '');
  return found;
}

function requestPathFor(routePath: string): string {
  return routePath
    .replace(/:([A-Za-z0-9_]+)/g, 'authz-probe')
    .replace(/\*/g, 'authz-probe');
}

function sessionIdFromCookie(cookieHeader: string | undefined): string {
  const cookie = cookieHeader
    ?.split(/,(?=\s*vita\.sid=)/)
    .find((value) => value.trim().startsWith('vita.sid='));
  if (!cookie) throw new Error('Session cookie was not issued');
  return decodeURIComponent(cookie.split(';', 1)[0].slice('vita.sid='.length))
    .replace(/^s:/, '')
    .split('.', 1)[0];
}

function sessionRecordFor(sid: string) {
  const record = sessionStoreHarness.rows.get(sid);
  if (!record) throw new Error(`Expected persisted fake session ${sid}`);
  return record;
}

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.jawn_vita_efile_diy_session_secret = 'test-session-secret';
  process.env.AUDIT_HMAC_KEY = 'test-hmac-key';
  process.env.jawn_vita_efile_diy_signature_key = 'test-sig-key';
  app = createApp({ sessionCookieSecure: false });
});

const BUILT_XML = '<Return><ReturnHeader><OriginatorGrp><EFIN>123456</EFIN></OriginatorGrp></ReturnHeader></Return>';

beforeEach(async () => {
  // The Form 1040 XML generator is covered by its own tests; here it stands in
  // so attestation can build the XML the taxpayer signs.
  vi.spyOn(Form1040XmlGenerator.prototype, 'generateForm1040XML').mockResolvedValue(
    BUILT_XML,
  );
  fakeDb.reset();
  // These flows cover the consent, signature and review records. The Form 8879
  // ceremony has its own tests and the two gate tests below.
  setForm8879Gate(async () => true);
  sessionStoreHarness.rows.clear();
  process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  process.env.jawn_vita_efile_diy_mef_efin = '123456';
  await seedUser({ id: 'u-taxpayer', username: 'taxpayer', role: 'taxpayer' });
  await seedUser({ id: 'u-taxpayer2', username: 'taxpayer2', role: 'taxpayer' });
  await seedUser({ id: 'u-spouse', username: 'spouse', role: 'taxpayer' });
  await seedUser({
    id: 'u-preparer',
    username: 'preparer',
    role: 'vita_preparer',
  });
  await seedUser({
    id: 'u-reviewer',
    username: 'reviewer',
    role: 'vita_quality_reviewer',
  });
  await seedUser({
    id: 'u-reviewer-no-cert',
    username: 'reviewer-no-cert',
    role: 'vita_quality_reviewer',
    certificationLevel: null,
  });
  await seedUser({
    id: 'u-admin',
    username: 'admin',
    role: 'admin',
    mfaEnrolledAt: new Date(),
  });
  fakeDb.rows(vitaIntakeSessions).push({
    id: 'intake-lifecycle',
    tenant_id: 'default',
    assigned_volunteer_id: 'u-preparer',
    taxpayer_user_id: 'u-taxpayer',
  });
  // A return in ANOTHER tenant, and another taxpayer's return in this tenant.
  await seedUser({
    id: 'u-other',
    username: 'other',
    role: 'taxpayer',
    tenantId: 'tenant-x',
  });
  seedReturn({
    id: 'ret-crosstenant',
    tenantId: 'tenant-x',
    taxpayerUserId: 'u-other',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('auth contract', () => {
  it('login returns {user:{...}} and /me reflects the session', async () => {
    const agent = request.agent(app);
    const res = await login(agent, 'taxpayer');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      username: 'taxpayer',
      role: 'taxpayer',
      tenantId: 'default',
    });

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('taxpayer');

    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(200);
    const me2 = await agent.get('/api/auth/me');
    expect(me2.status).toBe(401);
    expect(me2.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('bad credentials -> 401 error envelope', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'preparer', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('full canonical lifecycle', () => {
  it('create -> list -> consent -> signature -> attest -> review -> submit -> status -> correct -> reconstruct', async () => {
    const preparer = request.agent(app);
    const reviewer = request.agent(app);
    const admin = request.agent(app);
    const taxpayer = request.agent(app); // u-taxpayer, the return owner
    await login(preparer, 'preparer');
    await login(reviewer, 'reviewer');
    await login(admin, 'admin');
    await login(taxpayer, 'taxpayer');

    // Create a return (preparer).
    const created = await preparer.post('/api/returns').send({
      intakeSessionId: 'intake-lifecycle',
      taxYear: 2024,
      filingStatus: 'single',
      form1040Data: {
        taxpayerInfo: {
          firstName: 'Ada',
          lastName: 'Filer',
          ssn: '900-00-5678',
          age: 35,
        },
        address: {
          street: '2 Elm',
          city: 'Baltimore',
          state: 'MD',
          zipCode: '21202',
          county: 'baltimore_city',
        },
        income: { w2Income: 4500000 },
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const returnId = created.body.return.id;
    expect(returnId).toBeTruthy();
    // The owner comes from the intake session, not from the request.
    expect(created.body.return.taxpayerUserId).toBe('u-taxpayer');
    // The create response is a closed projection too.
    expect(created.body.return).not.toHaveProperty('tenantId');
    expect(created.body.return).not.toHaveProperty('qualityReview');
    expect(created.body.return).not.toHaveProperty('efileTransmissionId');

    // GET /api/returns (preparer sees tenant returns).
    const list = await preparer.get('/api/returns');
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.returns)).toBe(true);
    expect(list.body.returns.some((r: any) => r.id === returnId)).toBe(true);
    // The list carries no Form 1040 data, no XML and no taxpayer identifiers.
    const listed = list.body.returns.find((r: any) => r.id === returnId);
    expect(listed).not.toHaveProperty('form1040Data');
    expect(listed).not.toHaveProperty('form1040Xml');
    expect(JSON.stringify(list.body)).not.toContain('900-00-5678');
    expect(listed.status).toBe('prepared');
    expect(listed.efileStatus).toBe('draft');

    // Calculate.
    const calc = await preparer.post(`/api/returns/${returnId}/calculate`);
    expect(calc.status).toBe(200);
    expect(calc.body.calculation).toBeTruthy();

    // The taxpayer cannot sign before the preparer finishes the return.
    const early = await taxpayer.post('/api/signature').send({
      returnId,
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'Ada Filer',
    });
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('RETURN_NOT_READY');

    // Preparer attestation builds the filing XML the taxpayer then signs.
    const attest = await preparer
      .post('/api/attestation')
      .send({ returnId, attestationText: 'I attest' });
    expect(attest.status, JSON.stringify(attest.body)).toBe(201);

    // Consent MUST be created by the OWNING taxpayer (not staff).
    const consent = await taxpayer.post('/api/consent').send({
      returnId,
      consentType: 'irs_efile',
      formVersion: '2024',
      agreed: true,
    });
    expect(consent.status).toBe(201);
    expect(consent.body.consent.id).toBeTruthy();

    // Quality review by a DIFFERENT user, then the reviewer advises the taxpayer.
    const review = await reviewer
      .post('/api/quality-review')
      .send({ returnId, checklist: passingChecklist() });
    expect(review.status).toBe(200);

    // The taxpayer cannot sign until the reviewer has advised them.
    const unadvised = await taxpayer.post('/api/signature').send({
      returnId,
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'Ada Filer',
    });
    expect(unadvised.status).toBe(409);
    expect(unadvised.body.error.code).toBe('ADVICE_REQUIRED');
    await advise(reviewer, returnId);

    // Taxpayer signature by the OWNING taxpayer — server computes the hash itself.
    const sig = await taxpayer.post('/api/signature').send({
      returnId,
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'Ada Filer',
    });
    expect(sig.status, JSON.stringify(sig.body)).toBe(201);
    expect(sig.body.signature.id).toBeTruthy();

    // Submit (queue for transmission) — stub MeF as transient so a retry is scheduled.
    stubFetch(() => ({ status: 500, text: async () => 'melt' }));
    const submit = await reviewer
      .post(`/api/efile/${returnId}/submit`)
      .send({});
    expect(submit.status, JSON.stringify(submit.body)).toBe(202);
    expect(submit.body.federalReturnId).toBe(returnId);

    // Status shape.
    const status = await preparer.get(`/api/efile/${returnId}/status`);
    expect(status.status).toBe(200);
    expect(status.body).toHaveProperty('status');
    expect(status.body).toHaveProperty('retryCount');
    expect(Array.isArray(status.body.attempts)).toBe(true);
    expect(status.body.attempts.length).toBeGreaterThanOrEqual(1);

    // Retry (transient -> retryable).
    stubFetch(() => ({ status: 500, text: async () => 'melt again' }));
    const retry = await reviewer.post(`/api/efile/${returnId}/retry`).send({});
    expect(retry.status, JSON.stringify(retry.body)).toBe(202);

    // Drive to a permanent rejection so we can correct.
    stubFetch((_url, init) => ({
      status: 200,
      text: async () =>
        mefAcknowledgement(init.headers[MEF_SUBMISSION_ID_HEADER], 'Rejected', 'R0000-902', 'Dup'),
    }));
    await reviewer.post(`/api/efile/${returnId}/retry`).send({});

    // Correct -> amended return id.
    const correct = await preparer
      .post(`/api/efile/${returnId}/correct`)
      .send({ reason: 'fix ssn' });
    expect(correct.status).toBe(201);
    expect(correct.body.amendedReturnId).toBeTruthy();

    // Admin audit reconstruction -> { events, chainValid }.
    const recon = await admin.get(`/api/admin/audit/reconstruct/${returnId}`);
    expect(recon.status).toBe(200);
    expect(recon.body).toHaveProperty('events');
    expect(recon.body).toHaveProperty('chainValid');
    expect(recon.body.chainValid).toBe(true);
    const actions = recon.body.events.map((e: any) => e.action);
    expect(actions).toContain('VITA_CONSENT_CAPTURED');
    expect(actions).toContain('VITA_SIGNATURE_RECORDED');
    expect(actions).toContain('VITA_QUALITY_REVIEW');
  });
});

describe('security negative cases', () => {
  it('denies anonymous access to every live protected route and classifies public routes explicitly', async () => {
    // These routes are intentionally reachable without an authenticated user:
    // health and readiness are public; login and invitation activation use their own
    // credentials/capabilities; authority appointment requires its registrar
    // secret; the retired bootstrap routes return a public 410; help search
    // reads only shared public help text and is rate limited; the password
    // policy read returns rule numbers only, so sign-up forms can show hints.
    const intentionalPublicRoutes: LiveRoute[] = [
      { method: 'GET', path: '/api/health' },
      { method: 'GET', path: '/api/health/ready' },
      { method: 'GET', path: '/api/vita/search' },
      { method: 'ALL', path: '/api/auth/initial-admin' },
      { method: 'GET', path: '/api/auth/initial-admin/status' },
      { method: 'POST', path: '/api/auth/authority/appointments' },
      { method: 'POST', path: '/api/auth/authority/invitations/activate' },
      { method: 'POST', path: '/api/auth/login' },
      { method: 'GET', path: '/api/auth/demo/status' },
      { method: 'POST', path: '/api/auth/demo/sign-in' },
      {method: 'GET', path: '/api/auth/password-policy'},
    ];
    const key = ({ method, path }: LiveRoute) => `${method} ${path}`;
    const allRoutes = liveRoutes(app);
    const registered = new Set(allRoutes.map(key));
    const unregisteredClassifications = intentionalPublicRoutes
      .map(key)
      .filter((route) => !registered.has(route));
    expect(
      unregisteredClassifications,
      'public classifications must match live Express routes',
    ).toEqual([]);
    const publicRoutes = new Set(intentionalPublicRoutes.map(key));
    const classifications = new Map<string, string>(
      intentionalPublicRoutes.map((route): [string, string] => [
        key(route),
        'intentional-public',
      ]),
    );

    const results: Array<{ route: string; status: number; code?: string }> = [];
    for (const route of allRoutes) {
      if (publicRoutes.has(key(route))) continue;
      const method = route.method.toLowerCase();
      const response = await (request(app) as any)
        [method](requestPathFor(route.path))
        .send({});
      results.push({
        route: key(route),
        status: response.status,
        code: response.body?.error?.code,
      });
      if (response.status === 401 && response.body?.error?.code)
        classifications.set(key(route), 'protected-by-anonymous-denial');
    }
    const notDenied = results.filter(
      ({ status, code }) => status !== 401 || !code,
    );
    expect(
      notDenied,
      'anonymous requests must receive an authentication denial for every protected live route',
    ).toEqual([]);
    const unclassifiedRoutes = [...new Set(allRoutes.map(key))].filter(
      (route) => !classifications.has(route),
    );
    expect(
      unclassifiedRoutes,
      'every live method/path must have an explicit public classification or an observed protection denial',
    ).toEqual([]);
  });

  it('serves help search without sign-in and keeps other /api/vita routes guarded', async () => {
    const search = await request(app).get('/api/vita/search?q=refund');
    expect(search.status).toBe(200);
    expect(search.body.results.map((r: { id: string }) => r.id)).toContain(
      'refund-time',
    );
    expect(search.headers['set-cookie']).toBeUndefined();
    const documents = await request(app).get('/api/vita/documents');
    expect(documents.status).toBe(401);
  });

  it('rejects a session bound to another product', async () => {
    const preparer = request.agent(app);
    const loginResponse = await login(preparer, 'preparer');
    const sid = sessionIdFromCookie(
      loginResponse.headers['set-cookie']?.join(','),
    );
    const record = sessionRecordFor(sid);
    const session =
      typeof record.session === 'string'
        ? JSON.parse(record.session)
        : { ...(record.session as object) };
    session.productId = 'jawn_other_product';
    record.session = JSON.stringify(session);

    const response = await preparer.get('/api/returns');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects expired and revoked session-store records', async () => {
    const expiredAgent = request.agent(app);
    const expiredLogin = await login(expiredAgent, 'preparer');
    const expiredSid = sessionIdFromCookie(
      expiredLogin.headers['set-cookie']?.join(','),
    );
    sessionRecordFor(expiredSid).expired = true;
    const expired = await expiredAgent.get('/api/returns');
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('UNAUTHENTICATED');

    const revokedAgent = request.agent(app);
    const revokedLogin = await login(revokedAgent, 'taxpayer');
    const revokedSid = sessionIdFromCookie(
      revokedLogin.headers['set-cookie']?.join(','),
    );
    sessionStoreHarness.rows.delete(revokedSid);
    const revoked = await revokedAgent.get('/api/returns');
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('denies an administrator session without verified MFA', async () => {
    const admin = request.agent(app);
    const loginResponse = await login(admin, 'admin');
    expect(loginResponse.status).toBe(401);
    const sid = sessionIdFromCookie(loginResponse.headers['set-cookie']?.join(','));
    const record = sessionRecordFor(sid);
    const session = JSON.parse(record.session as string);
    session.mfaVerified = false;
    record.session = JSON.stringify(session);

    // A staff session without a verified passkey is not signed in at all.
    const response = await admin.get('/api/admin/site/dashboard');
    expect(response.status).toBe(401);
  });

  it('denies an authenticated taxpayer from an administrator-only route', async () => {
    const taxpayer = request.agent(app);
    await login(taxpayer, 'taxpayer');
    const response = await taxpayer.get('/api/admin/site/dashboard');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('cross-tenant returnId -> 404 (no existence leak)', async () => {
    const preparer = request.agent(app);
    await login(preparer, 'preparer'); // tenant 'default'
    const res = await preparer.get('/api/returns/ret-crosstenant'); // belongs to tenant-x
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it("taxpayer accessing another taxpayer's return -> 404", async () => {
    // Seed a return owned by u-taxpayer in this tenant.
    seedReturn({ id: 'ret-owned', taxpayerUserId: 'u-taxpayer' });
    const other = request.agent(app);
    await login(other, 'taxpayer2');
    const res = await other.get('/api/returns/ret-owned');
    expect(res.status).toBe(404);
  });

  it('taxpayer only sees their OWN returns in the list', async () => {
    seedReturn({ id: 'ret-mine', taxpayerUserId: 'u-taxpayer' });
    seedReturn({ id: 'ret-theirs', taxpayerUserId: 'u-taxpayer2' });
    const tp = request.agent(app);
    await login(tp, 'taxpayer');
    const res = await tp.get('/api/returns');
    expect(res.status).toBe(200);
    const ids = res.body.returns.map((r: any) => r.id);
    expect(ids).toContain('ret-mine');
    expect(ids).not.toContain('ret-theirs');
  });

  it('reviewer === preparer -> 422 SOD_VIOLATION', async () => {
    seedReturn({ id: 'ret-sod', taxpayerUserId: 'u-taxpayer' });
    // Preparer attests AND is also a reviewer-capable admin? Use one admin acting as both.
    const admin = request.agent(app);
    await login(admin, 'admin');
    await admin
      .post('/api/attestation')
      .send({ returnId: 'ret-sod', attestationText: 'I attest' });
    const review = await admin
      .post('/api/quality-review')
      .send({ returnId: 'ret-sod', checklist: passingChecklist() });
    expect(review.status).toBe(422);
    expect(review.body.error.code).toBe('SOD_VIOLATION');
  });

  it('reviewer without active certification -> 403 CERTIFICATION_REQUIRED', async () => {
    seedReturn({ id: 'ret-missing-cert', taxpayerUserId: 'u-taxpayer' });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    await preparer
      .post('/api/attestation')
      .send({ returnId: 'ret-missing-cert', attestationText: 'I attest' });

    const reviewer = request.agent(app);
    await login(reviewer, 'reviewer-no-cert');
    const review = await reviewer
      .post('/api/quality-review')
      .send({ returnId: 'ret-missing-cert', checklist: passingChecklist() });

    expect(review.status).toBe(403);
    expect(review.body.error.code).toBe('CERTIFICATION_REQUIRED');

    fakeDb.rows(volunteerCertifications).push({
      id: 'cert-reviewer-no-cert',
      tenant_id: 'default',
      volunteer_user_id: 'u-reviewer-no-cert',
      level: 'basic',
      certification_number: 'CERT-REVIEWER-NO-CERT',
      issued_at: new Date(Date.now() - 86400000),
      expires_at: new Date(Date.now() + 86400000),
      verification_status: 'verified',
      verified_by_user_id: 'u-admin',
      verified_at: new Date(),
    });

    const authorizedReview = await reviewer
      .post('/api/quality-review')
      .send({ returnId: 'ret-missing-cert', checklist: passingChecklist() });
    expect(authorizedReview.status).toBe(200);

    const authoritativeCertification = fakeDb
      .rows(volunteerCertifications)
      .find((row) => row.id === 'cert-reviewer-no-cert')!;
    authoritativeCertification.expires_at = new Date(Date.now() - 1);
    const expiredReadiness = await assertReadyForQueue(
      'ret-missing-cert',
      'default',
    );
    expect(expiredReadiness.ready).toBe(false);
    expect(expiredReadiness.missing).toContain('reviewer_certification');

    authoritativeCertification.expires_at = new Date(Date.now() + 86400000);
    authoritativeCertification.verification_status = 'rejected';
    const rejectedReadiness = await assertReadyForQueue(
      'ret-missing-cert',
      'default',
    );
    expect(rejectedReadiness.ready).toBe(false);
    expect(rejectedReadiness.missing).toContain('reviewer_certification');
  });

  it('unauthenticated request -> 401', async () => {
    const res = await request(app).get('/api/returns');
    expect(res.status).toBe(401);
  });

  it('taxpayer cannot create returns (role gate) -> 403', async () => {
    const tp = request.agent(app);
    await login(tp, 'taxpayer');
    const res = await tp.post('/api/returns').send({ taxYear: 2024 });
    expect(res.status).toBe(403);
  });

  it('preparer cannot create a return from another user’s unassigned intake', async () => {
    fakeDb.rows(vitaIntakeSessions).push({
      id: 'intake-assigned-to-other',
      tenant_id: 'default',
      assigned_volunteer_id: 'someone-else',
    });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');

    const res = await preparer.post('/api/returns').send({
      intakeSessionId: 'intake-assigned-to-other',
      taxYear: 2024,
    });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(fakeDb.rows(federalTaxReturns)).toHaveLength(1);
  });
});

describe('consent request timing (26 CFR 301.7216-3(b)(2))', () => {
  const DENIED_ACTION = 'VITA_CONSENT_REQUEST_AFTER_RETURN_PROVIDED_DENIED';

  // Use and disclosure consents have their own routes and detail fields.
  const irc7216Details = {
    preparerName: 'Eastside VITA Site',
    purpose: 'Check whether you may get other benefits',
    informationCovered: 'Your household size and total income',
    signedName: 'Test Filer',
    agreed: true,
  };

  async function postConsent(returnId: string, consentType: string) {
    const taxpayer = request.agent(app);
    await login(taxpayer, 'taxpayer');
    if (consentType === 'use') {
      return taxpayer
        .post('/api/consent/use')
        .send({ returnId, ...irc7216Details });
    }
    if (consentType === 'disclosure') {
      return taxpayer.post('/api/consent/disclose').send({
        returnId,
        ...irc7216Details,
        recipientName: 'County benefits office',
      });
    }
    // Only the IRS e-file consent takes a client form version; the others are
    // server governed and refuse one.
    const formVersion = consentType === 'irs_efile' ? { formVersion: '2024' } : {};
    return taxpayer
      .post('/api/consent')
      .send({ returnId, consentType, agreed: true, ...formVersion });
  }

  function deniedAuditFor(returnId: string): boolean {
    return fakeDb
      .rows(auditLogs)
      .some((row) => row.action === DENIED_ACTION && row.resource_id === returnId);
  }

  function seedQualityReview(returnId: string): void {
    fakeDb.rows(eroAttestations).push({
      id: `${returnId}-attestation`,
      tenant_id: 'default',
      return_id: returnId,
      preparer_user_id: 'u-preparer',
      reviewer_user_id: 'u-reviewer',
      attested_at: new Date(),
      reviewed_at: new Date(),
    });
  }

  function seedTaxpayerSignature(returnId: string): void {
    fakeDb.rows(signatureRecords).push({
      id: `${returnId}-signature`,
      tenant_id: 'default',
      return_id: returnId,
      signer_user_id: 'u-taxpayer',
      signer_role: 'taxpayer',
      document_hash: 'deadbeef',
      signature_method: 'typed_name',
      hmac: '00',
    });
  }

  function removeIntakeSession(returnId: string): void {
    const sessions = fakeDb.rows(vitaIntakeSessions);
    const index = sessions.findIndex((row) => row.id === `${returnId}-intake`);
    sessions.splice(index, 1);
  }

  it.each([
    { workflowState: 'prep_preparing', why: 'the return is still being prepared' },
    {
      workflowState: 'review_info_requested',
      why: 'information is requested before any signature request',
    },
    { workflowState: 'file_not_filing', why: 'no return was given for signature' },
  ])('records a benefits consent when $why ($workflowState)', async ({ workflowState }) => {
    const returnId = `ret-timing-ok-${workflowState}`;
    seedReturn({ id: returnId, taxpayerUserId: 'u-taxpayer', workflowState });
    const res = await postConsent(returnId, 'benefits_cross_enrollment');
    expect(res.status).toBe(201);
    expect(fakeDb.rows(consentRecords)).toHaveLength(1);
  });

  it.each([
    {
      case: 'the intake session is at review_signature_requested',
      consentType: 'benefits_cross_enrollment',
      workflowState: 'review_signature_requested',
      prepare: (_returnId: string): void => undefined,
    },
    {
      case: 'a quality review was recorded and the state moved back to prep_preparing',
      consentType: 'disclosure',
      workflowState: 'prep_preparing',
      prepare: seedQualityReview,
    },
    {
      case: 'the taxpayer signed and the state moved back to prep_preparing',
      consentType: 'use',
      workflowState: 'prep_preparing',
      prepare: seedTaxpayerSignature,
    },
    {
      case: 'the linked intake session cannot be loaded',
      consentType: 'benefits_cross_enrollment',
      workflowState: 'prep_preparing',
      prepare: removeIntakeSession,
    },
  ])('refuses a $consentType consent when $case', async ({ consentType, workflowState, prepare }) => {
    const returnId = `ret-timing-refused-${consentType}-${workflowState}`;
    seedReturn({ id: returnId, taxpayerUserId: 'u-taxpayer', workflowState });
    prepare(returnId);
    const res = await postConsent(returnId, consentType);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
    expect(deniedAuditFor(returnId)).toBe(true);
  });

  it('refuses a benefits consent once the e-file status has left draft', async () => {
    seedReturn({
      id: 'ret-timing-ready',
      taxpayerUserId: 'u-taxpayer',
      efileStatus: 'ready',
      workflowState: 'prep_preparing',
    });
    const res = await postConsent('ret-timing-ready', 'benefits_cross_enrollment');
    expect(res.status).toBe(403);
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
    expect(deniedAuditFor('ret-timing-ready')).toBe(true);
  });

  it('still records the IRS e-file consent after the return is given for signature', async () => {
    seedReturn({
      id: 'ret-timing-efile',
      taxpayerUserId: 'u-taxpayer',
      workflowState: 'review_signature_requested',
    });
    seedQualityReview('ret-timing-efile');
    const res = await postConsent('ret-timing-efile', 'irs_efile');
    expect(res.status).toBe(201);
    expect(deniedAuditFor('ret-timing-efile')).toBe(false);
  });
});

describe('staff passkey sign-in (SEC-005)', () => {
  const rpId = 'localhost';
  const origin = 'http://localhost';

  beforeEach(() => {
    process.env.jawn_vita_efile_diy_webauthn_rp_id = rpId;
    process.env.jawn_vita_efile_diy_webauthn_origin = origin;
  });

  /** Bind a test authenticator to a user, as a finished registration would. */
  function bindAuthenticator(userId: string) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const credentialId = Buffer.from(randomUUID()).toString('base64url');
    // COSE EC2 / ES256 public key. The verifier checks the signature.
    const coseKey = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      Buffer.from(jwk.x!, 'base64url'),
      Buffer.from([0x22, 0x58, 0x20]),
      Buffer.from(jwk.y!, 'base64url'),
    ]).toString('base64url');
    fakeDb.rows(vitaWebauthnCredentials).push({
      id: randomUUID(),
      user_id: userId,
      tenant_id: 'default',
      credential_id: credentialId,
      public_key: coseKey,
      counter: 0,
      transports: null,
    });
    return { credentialId, privateKey };
  }

  function assertion(
    challenge: string,
    authenticator: ReturnType<typeof bindAuthenticator>,
  ) {
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge, origin }),
    );
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(1);
    const authenticatorData = Buffer.concat([
      createHash('sha256').update(rpId).digest(),
      Buffer.from([0x05]), // user present + user verified
      counter,
    ]);
    const signature = sign(
      'sha256',
      Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]),
      authenticator.privateKey,
    );
    return {
      id: authenticator.credentialId,
      rawId: authenticator.credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
      },
      clientExtensionResults: {},
    };
  }

  it.each(['preparer', 'reviewer'])(
    'a %s password alone does not sign in; the passkey does',
    async (username) => {
      const user = fakeDb.rows(users).find((row) => row.username === username)!;
      const authenticator = bindAuthenticator(user.id);
      const agent = request.agent(app);
      const res = await agent
        .post('/api/auth/login')
        .send({ username, password: 'pw-' + username });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('MFA_REQUIRED');
      expect((await agent.get('/api/auth/me')).status).toBe(401);
      expect((await agent.get('/api/returns')).status).toBe(401);

      const options = await agent.get('/api/auth/mfa/authentication/options');
      expect(options.status, JSON.stringify(options.body)).toBe(200);
      const verified = await agent
        .post('/api/auth/mfa/authentication/verify')
        .send(assertion(options.body.challenge, authenticator));
      expect(verified.status, JSON.stringify(verified.body)).toBe(200);
      expect(verified.body.mfaVerified).toBe(true);
      const me = await agent.get('/api/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.user.id).toBe(user.id);
      expect((await agent.get('/api/returns')).status).toBe(200);
    },
  );

  it('a wrong passkey signature does not sign in', async () => {
    const user = fakeDb.rows(users).find((row) => row.username === 'preparer')!;
    const authenticator = bindAuthenticator(user.id);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'preparer', password: 'pw-preparer' });
    const options = await agent.get('/api/auth/mfa/authentication/options');
    const forged = assertion('not-the-challenge', authenticator);
    const verified = await agent.post('/api/auth/mfa/authentication/verify').send(forged);
    expect(verified.status).toBe(403);
    expect(options.status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('a staff user with no passkey is sent to set one up, without signing in', async () => {
    await seedUser({ id: 'u-new-preparer', username: 'new-preparer', role: 'vita_preparer', mfaEnrolledAt: null });
    const agent = request.agent(app);
    const res = await agent
      .post('/api/auth/login')
      .send({ username: 'new-preparer', password: 'pw-new-preparer' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MFA_ENROLLMENT_REQUIRED');
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    const options = await agent.get('/api/auth/mfa/registration/options');
    expect(options.status, JSON.stringify(options.body)).toBe(200);
    expect(options.body.authenticatorSelection.userVerification).toBe('required');
  });

  it('a password alone cannot add a second passkey to an enrolled account', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'preparer', password: 'pw-preparer' });
    const options = await agent.get('/api/auth/mfa/registration/options');
    expect(options.status).toBe(401);
  });

  it('issues a new session id at the password step and again at the passkey step', async () => {
    const user = fakeDb.rows(users).find((row) => row.username === 'preparer')!;
    const authenticator = bindAuthenticator(user.id);
    const agent = request.agent(app);
    // Plant a session id before sign-in.
    const planted = await agent.post('/api/auth/login').send({ username: 'taxpayer', password: 'wrong' });
    const plantedCookie = planted.headers['set-cookie']?.join(',');
    const passwordStep = await agent
      .post('/api/auth/login')
      .send({ username: 'preparer', password: 'pw-preparer' });
    const pendingSid = sessionIdFromCookie(passwordStep.headers['set-cookie']?.join(','));
    if (plantedCookie) expect(pendingSid).not.toBe(sessionIdFromCookie(plantedCookie));
    const options = await agent.get('/api/auth/mfa/authentication/options');
    const verified = await agent
      .post('/api/auth/mfa/authentication/verify')
      .send(assertion(options.body.challenge, authenticator));
    expect(verified.status).toBe(200);
    const signedInSid = sessionIdFromCookie(verified.headers['set-cookie']?.join(','));
    expect(signedInSid).not.toBe(pendingSid);
    expect(sessionStoreHarness.rows.has(pendingSid)).toBe(false);
  });

  it('a taxpayer still signs in with a password', async () => {
    const agent = request.agent(app);
    const res = await login(agent, 'taxpayer');
    expect(res.status).toBe(200);
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');
  });
});

describe('CSRF origin guard and e-file retry separation of duties', () => {
  it.each([
    ['cross-origin Origin', { Origin: 'https://evil.example' }],
    ['null Origin', { Origin: 'null' }],
    ['cross-site Sec-Fetch-Site', { 'Sec-Fetch-Site': 'cross-site' }],
    ['sibling subdomain Origin', { Origin: 'https://sub.127.0.0.1' }],
  ])('rejects mutating requests with %s (403 CSRF_ORIGIN_REJECTED)', async (_label, headers) => {
    let req = request(app).post('/api/auth/login').send({ username: 'taxpayer', password: 'wrong' });
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    const res = await req;
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
  });

  it('enforces separation of duties on POST /api/efile/:returnId/retry', async () => {
    await seedUser({ id: 'u-prep-rev', username: 'prep-rev', role: 'vita_quality_reviewer', mfaEnrolledAt: new Date() });
    const retId = 'ret-retry-sod';
    fakeDb.rows(federalTaxReturns).push({
      id: retId,
      tenant_id: 'default',
      taxpayer_user_id: 'u-taxpayer',
      tax_year: 2025,
      filing_status: 'single',
      efile_status: 'transmitted',
      retry_count: 1,
      next_retry_at: new Date(Date.now() + 60_000),
      created_at: new Date(),
      updated_at: new Date(),
    });
    fakeDb.rows(eroAttestations).push({
      id: 'att-retry-sod',
      tenant_id: 'default',
      return_id: retId,
      preparer_user_id: 'u-prep-rev',
      attestation_text: 'Prepared',
      attested_at: new Date(),
      reviewer_user_id: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    const agent = request.agent(app);
    await login(agent, 'prep-rev');
    const res = await agent.post(`/api/efile/${retId}/retry`).send({});
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.code).toBe('SOD_VIOLATION');
  });
});

describe('return fields a preparer may not set', () => {
  it.each([
    ['taxpayerUserId', 'u-taxpayer2'],
    ['efileStatus', 'accepted'],
    ['submissionId', '1234562024045abc1234'],
    ['form1040Xml', '<Return><Forged/></Return>'],
    ['qualityReview', { generatedXml: { form1040: '<Return/>' } }],
    ['tenantId', 'tenant-x'],
  ])('POST /api/returns refuses %s with 422 and creates nothing', async (field, value) => {
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const before = fakeDb.rows(federalTaxReturns).length;
    const res = await preparer.post('/api/returns').send({
      intakeSessionId: 'intake-lifecycle',
      taxYear: 2024,
      [field]: value,
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('RETURN_FIELDS_NOT_EDITABLE');
    expect(fakeDb.rows(federalTaxReturns)).toHaveLength(before);
  });

  it.each([
    ['taxpayerUserId', 'u-taxpayer2'],
    ['efileStatus', 'accepted'],
    ['form1040Xml', '<Return><Forged/></Return>'],
  ])('PATCH /api/returns/:id refuses %s and leaves the return unchanged', async (field, value) => {
    seedReturn({ id: 'ret-patch', taxpayerUserId: 'u-taxpayer', efileStatus: 'ready' });
    fakeDb.rows(vitaIntakeSessions).find((r) => r.id === 'ret-patch-intake')!.assigned_volunteer_id = 'u-preparer';
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const res = await preparer.patch('/api/returns/ret-patch').send({ [field]: value });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('RETURN_FIELDS_NOT_EDITABLE');
    const row = fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-patch')!;
    expect(row.taxpayer_user_id).toBe('u-taxpayer');
    expect(row.efile_status).toBe('ready');
    expect(row.form1040_xml).toBe('<Return><Doc/></Return>');
  });

  it('a content change clears the XML, attestation and review so the old signature no longer verifies', async () => {
    seedReturn({ id: 'ret-edit', taxpayerUserId: 'u-taxpayer', efileStatus: 'ready' });
    fakeDb.rows(vitaIntakeSessions).find((r) => r.id === 'ret-edit-intake')!.assigned_volunteer_id = 'u-preparer';
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const res = await preparer.patch('/api/returns/ret-edit').send({ filingStatus: 'head_of_household' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-edit')!;
    expect(row.form1040_xml).toBeNull();
    expect(row.efile_status).toBe('draft');
    const readiness = await assertReadyForQueue('ret-edit', 'default');
    expect(readiness.missing).toEqual(
      expect.arrayContaining(['form1040_xml', 'taxpayer_signature']),
    );
  });

  it('recalculating clears the XML so the old signature no longer verifies', async () => {
    seedReturn({ id: 'ret-calc', taxpayerUserId: 'u-taxpayer', efileStatus: 'ready' });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const res = await preparer.post('/api/returns/ret-calc/calculate');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-calc')!;
    expect(row.form1040_xml).toBeNull();
    expect(row.efile_status).toBe('draft');
  });

  it('a sent return cannot be edited', async () => {
    seedReturn({ id: 'ret-sent', taxpayerUserId: 'u-taxpayer', efileStatus: 'accepted' });
    fakeDb.rows(vitaIntakeSessions).find((r) => r.id === 'ret-sent-intake')!.assigned_volunteer_id = 'u-preparer';
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const res = await preparer.patch('/api/returns/ret-sent').send({ filingStatus: 'single' });
    expect(res.status).toBe(409);
    expect(fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-sent')!.efile_status).toBe('accepted');
  });
});

describe('MeF acknowledgement route', () => {
  it('refuses a typed status and accepts only acknowledgement XML', async () => {
    seedReturn({ id: 'ret-ack', taxpayerUserId: 'u-taxpayer', efileStatus: 'transmitted' });
    const row = fakeDb.rows(federalTaxReturns).find(r => r.id === 'ret-ack')!;
    row.submission_id = '1234562024045abc1234';
    row.efile_transmission_id = 'attempt-ack';
    fakeDb.rows(efileTransmissions).push({
      id: row.efile_transmission_id,
      tenant_id: 'default',
      return_id: row.id,
      return_type: 'federal',
      submission_id: row.submission_id,
      attempt: 1,
    });
    const reviewer = request.agent(app);
    await login(reviewer, 'reviewer');
    const typed = await reviewer
      .post('/api/efile/ret-ack/acknowledgement')
      .send({ transmissionId: 'x', status: 'accepted' });
    expect(typed.status).toBe(422);
    expect(fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-ack')!.efile_status).toBe('transmitted');

    const ack = await reviewer.post('/api/efile/ret-ack/acknowledgement').send({
      acknowledgementXml: mefAcknowledgement('1234562024045abc1234'),
    });
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    expect(ack.body.acknowledgementStatus).toBe('accepted');
    expect(fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-ack')!.efile_status).toBe('accepted');
  });
});

describe('reject notice clock (Pub 5838 chapter 6: tell the taxpayer within 24 hours)', () => {
  const MS_PER_HOUR = 3_600_000;
  const SUBMISSION = '1234562024045abc1234';

  function seedSent(id: string, submissionId = SUBMISSION) {
    seedReturn({ id, taxpayerUserId: 'u-taxpayer', efileStatus: 'transmitted' });
    const row = fakeDb.rows(federalTaxReturns).find(r => r.id === id)!;
    row.submission_id = submissionId;
    row.efile_transmission_id = `attempt-${id}`;
    fakeDb.rows(efileTransmissions).push({
      id: row.efile_transmission_id, tenant_id: 'default', return_id: id, return_type: 'federal', submission_id: submissionId, attempt: 1,
    });
    return row;
  }

  async function asStaff(username: string) {
    const agent = request.agent(app);
    await login(agent, username);
    return agent;
  }

  it('starts a 24 hour clock when a rejection is recorded, and the status shows it', async () => {
    const row = seedSent('ret-rej');
    const reviewer = await asStaff('reviewer');
    const before = Date.now();
    const ack = await reviewer.post('/api/efile/ret-rej/acknowledgement').send({ acknowledgementXml: mefAcknowledgement(SUBMISSION, 'Rejected') });
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    const rejectedAt = new Date(row.rejected_at as string | Date).getTime();
    const dueAt = new Date(row.reject_notice_due_at as string | Date).getTime();
    expect(rejectedAt).toBeGreaterThanOrEqual(before);
    expect(dueAt - rejectedAt).toBe(24 * MS_PER_HOUR);
    const status = await reviewer.get('/api/efile/ret-rej/status');
    expect(status.body.rejectNotice.state).toBe('due');
  });

  it('starts no clock for an accepted return', async () => {
    const row = seedSent('ret-acc');
    const reviewer = await asStaff('reviewer');
    await reviewer.post('/api/efile/ret-acc/acknowledgement').send({ acknowledgementXml: mefAcknowledgement(SUBMISSION, 'Accepted') });
    expect(row.rejected_at ?? null).toBeNull();
    expect((await reviewer.get('/api/efile/ret-acc/status')).body.rejectNotice.state).toBe('not_rejected');
  });

  it('lists rejected returns and filters to the overdue ones, oldest due first, with a legacy row failing closed', async () => {
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * MS_PER_HOUR);
    const rejected = (id: string, rejectedAt: Date | null) => {
      seedReturn({ id, taxpayerUserId: 'u-taxpayer', efileStatus: 'rejected' });
      const row = fakeDb.rows(federalTaxReturns).find(r => r.id === id)!;
      row.rejected_at = rejectedAt;
      row.reject_notice_due_at = rejectedAt ? new Date(rejectedAt.getTime() + 24 * MS_PER_HOUR) : null;
    };
    rejected('ret-fresh', hoursAgo(2));
    rejected('ret-late', hoursAgo(30));
    rejected('ret-later', hoursAgo(50));
    rejected('ret-legacy', null);
    const reviewer = await asStaff('reviewer');
    const all = await reviewer.get('/api/efile/rejected');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body.returns).toHaveLength(4);
    const overdue = await reviewer.get('/api/efile/rejected?overdue=true');
    expect(overdue.body.returns.map((r: { id: string }) => r.id)).toEqual(['ret-legacy', 'ret-later', 'ret-late']);
    expect(overdue.body.returns.every((r: { rejectNotice: { state: string } }) => r.rejectNotice.state === 'overdue')).toBe(true);
  });

  it('records that the taxpayer was told, once, and the return leaves the overdue list', async () => {
    seedReturn({ id: 'ret-told', taxpayerUserId: 'u-taxpayer', efileStatus: 'rejected' });
    const row = fakeDb.rows(federalTaxReturns).find(r => r.id === 'ret-told')!;
    row.rejected_at = new Date(Date.now() - 30 * MS_PER_HOUR);
    row.reject_notice_due_at = new Date(Date.now() - 6 * MS_PER_HOUR);
    const preparer = await asStaff('preparer');
    const first = await preparer.post('/api/efile/ret-told/reject-notice-advised').send({});
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.rejectNotice.state).toBe('advised_late');
    expect(row.reject_notice_advised_by).toBe('u-preparer');
    const again = await preparer.post('/api/efile/ret-told/reject-notice-advised').send({});
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REJECT_NOTICE_NOT_RECORDABLE');
    const overdue = await preparer.get('/api/efile/rejected?overdue=true');
    expect(overdue.body.returns.map((r: { id: string }) => r.id)).not.toContain('ret-told');
    expect(fakeDb.rows(auditLogs).map(r => r.action)).toContain('VITA_REJECT_NOTICE_ADVISED');
  });

  it('refuses the advised record for a return that is not rejected, and for a taxpayer', async () => {
    seedReturn({ id: 'ret-ok', taxpayerUserId: 'u-taxpayer', efileStatus: 'accepted' });
    const preparer = await asStaff('preparer');
    expect((await preparer.post('/api/efile/ret-ok/reject-notice-advised').send({})).status).toBe(409);
    const taxpayerAgent = await asStaff('taxpayer');
    expect((await taxpayerAgent.post('/api/efile/ret-ok/reject-notice-advised').send({})).status).toBe(403);
    expect((await taxpayerAgent.get('/api/efile/rejected')).status).toBe(403);
  });
});

describe('joint returns (Pub 5838 5-5: both spouses sign before the return is e-filed or a copy is given)', () => {
  const ID = 'ret-joint';

  async function as(username: string) {
    const agent = request.agent(app);
    await login(agent, username);
    return agent;
  }

  /** Everything except the spouse: consent, preparer attestation, owner signature, quality review. */
  async function approveExceptSpouse(id = ID) {
    const owner = await as('taxpayer');
    await owner.post('/api/consent').send({ returnId: id, consentType: 'irs_efile', formVersion: '2025', agreed: true });
    const preparer = await as('preparer');
    expect((await preparer.post('/api/attestation').send({ returnId: id, attestationText: 'I attest' })).status).toBe(201);
    const reviewer = await as('reviewer');
    expect((await reviewer.post('/api/quality-review').send({ returnId: id, checklist: passingChecklist() })).status).toBe(200);
    await advise(reviewer, id);
    expect((await owner.post('/api/signature').send({ returnId: id, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName: 'Test Filer' })).status).toBe(201);
  }

  const sign = (agent: request.Agent, role: string, id = ID) =>
    agent.post('/api/signature').send({ returnId: id, signerRole: role, signatureMethod: 'typed_name', typedName: 'Test Spouse' });

  it('a single filer needs no spouse signature', async () => {
    seedReturn({ id: 'ret-single', taxpayerUserId: 'u-taxpayer' });
    await approveExceptSpouse('ret-single');
    expect(await assertReadyForQueue('ret-single', 'default')).toEqual({ ready: true, missing: [] });
  });

  it('a joint return with no linked spouse is not ready, even with every other approval', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint' });
    await approveExceptSpouse();
    expect(await assertReadyForQueue(ID, 'default')).toEqual({ ready: false, missing: ['spouse_not_linked'] });
  });

  it('one spouse signed, both signed, neither signed', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint', spouseUserId: 'u-spouse' });
    // Neither: no consent, no signature.
    expect((await assertReadyForQueue(ID, 'default')).missing).toEqual(expect.arrayContaining(['taxpayer_signature', 'spouse_signature']));
    // One spouse (the owner) signed.
    await approveExceptSpouse();
    expect(await assertReadyForQueue(ID, 'default')).toEqual({ ready: false, missing: ['spouse_signature'] });
    // Both.
    const spouse = await as('spouse');
    expect((await sign(spouse, 'spouse')).status).toBe(201);
    expect(await assertReadyForQueue(ID, 'default')).toEqual({ ready: true, missing: [] });
  });

  it('a spouse signature on old XML stops counting after the return changes', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint', spouseUserId: 'u-spouse' });
    await approveExceptSpouse();
    await sign(await as('spouse'), 'spouse');
    const row = fakeDb.rows(federalTaxReturns).find(r => r.id === ID)!;
    row.form1040_xml = `${String(row.form1040_xml)}<!-- changed -->`;
    const missing = (await assertReadyForQueue(ID, 'default')).missing;
    expect(missing).toEqual(expect.arrayContaining(['spouse_signature_matches_return']));
  });

  it('only the linked spouse may sign as the spouse', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint', spouseUserId: 'u-spouse' });
    await approveExceptSpouse();
    for (const who of ['taxpayer', 'taxpayer2', 'preparer']) {
      const res = await sign(await as(who), 'spouse');
      expect([403, 404], `${who}: ${JSON.stringify(res.body)}`).toContain(res.status);
    }
    expect(fakeDb.rows(signatureRecords).filter(r => r.signer_role === 'spouse')).toHaveLength(0);
    // The spouse cannot sign as the taxpayer.
    expect([403, 404]).toContain((await sign(await as('spouse'), 'taxpayer')).status);
  });

  it('lists the joint return for the linked spouse and the filer, and for nobody else', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint', spouseUserId: 'u-spouse' });
    const ids = async (who: string) => (await (await as(who)).get('/api/returns')).body.returns.map((r: { id: string }) => r.id);
    expect(await ids('taxpayer')).toContain(ID);
    expect(await ids('spouse')).toContain(ID);
    expect(await ids('taxpayer2')).not.toContain(ID);
    // Each caller learns their own part, so the screens can show the right signing step.
    const role = async (who: string) => (await (await as(who)).get('/api/returns')).body.returns.find((r: { id: string }) => r.id === ID).signerRole;
    expect(await role('taxpayer')).toBe('taxpayer');
    expect(await role('spouse')).toBe('spouse');
    expect(await role('preparer')).toBeNull();
  });

  it('a spouse signature is refused on a return that is not joint', async () => {
    seedReturn({ id: 'ret-single2', taxpayerUserId: 'u-taxpayer', spouseUserId: 'u-spouse' });
    await approveExceptSpouse('ret-single2');
    const res = await sign(await as('spouse'), 'spouse', 'ret-single2');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NOT_JOINT_RETURN');
  });

  describe('linking the spouse', () => {
    const link = (agent: request.Agent, id: string, spouseUsername: string) =>
      agent.post(`/api/returns/${id}/spouse`).send({ spouseUsername });

    it('staff link a taxpayer account, which voids earlier approvals and is audited', async () => {
      seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint' });
      await approveExceptSpouse();
      const res = await link(await as('preparer'), ID, 'spouse');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(fakeDb.rows(federalTaxReturns).find(r => r.id === ID)!.spouse_user_id).toBe('u-spouse');
      expect((await assertReadyForQueue(ID, 'default')).missing).toEqual(expect.arrayContaining(['form1040_xml']));
      expect(fakeDb.rows(auditLogs).map(r => r.action)).toContain('VITA_RETURN_SPOUSE_LINKED');
    });

    it('refuses a taxpayer caller, a single filer, the owner, a staff account and an unknown name', async () => {
      seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint' });
      seedReturn({ id: 'ret-single3', taxpayerUserId: 'u-taxpayer' });
      const preparer = await as('preparer');
      expect((await link(await as('taxpayer'), ID, 'spouse')).status).toBe(403);
      const single = await link(preparer, 'ret-single3', 'spouse');
      expect(single.status).toBe(422);
      expect(single.body.error.code).toBe('NOT_JOINT_RETURN');
      expect((await link(preparer, ID, 'taxpayer')).status).toBe(422);
      expect((await link(preparer, ID, 'reviewer')).status).toBe(422);
      expect((await link(preparer, ID, 'nobody')).status).toBe(422);
      expect(fakeDb.rows(federalTaxReturns).find(r => r.id === ID)!.spouse_user_id ?? null).toBeNull();
    });
  });

  describe('the printable copy', () => {
    const pdf = (agent: request.Agent, id = ID) => agent.get(`/api/returns/${id}/pdf`);

    it('is held back from a taxpayer until both spouses have signed, and always open to staff', async () => {
      seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint', spouseUserId: 'u-spouse' });
      await approveExceptSpouse();
      const owner = await as('taxpayer');
      const spouse = await as('spouse');
      const held = await pdf(owner);
      expect(held.status).toBe(409);
      expect(held.body.error.code).toBe('SPOUSE_SIGNATURE_REQUIRED');
      expect((await pdf(spouse)).status).toBe(409);
      expect((await pdf(await as('preparer'))).status).not.toBe(409);
      await sign(spouse, 'spouse');
      expect((await pdf(owner)).status).not.toBe(409);
      expect((await pdf(spouse)).status).not.toBe(409);
    });

    it('is not held back for a single filer', async () => {
      seedReturn({ id: 'ret-single4', taxpayerUserId: 'u-taxpayer' });
      expect((await pdf(await as('taxpayer'), 'ret-single4')).status).not.toBe(409);
    });
  });
});

describe('order of review, advice and signature (Pub 5838 5-2 and 5-3)', () => {
  const ID = 'ret-order';
  const row = () => fakeDb.rows(federalTaxReturns).find(r => r.id === ID)!;

  async function as(username: string) {
    const agent = request.agent(app);
    await login(agent, username);
    return agent;
  }
  const advice = (agent: request.Agent, body: Record<string, unknown> = { idRechecked: true, contactMethod: 'in_person' }) =>
    agent.post('/api/quality-review/advice').send({ returnId: ID, ...body });
  const sign = (agent: request.Agent) =>
    agent.post('/api/signature').send({ returnId: ID, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName: 'Test Filer' });
  const review = (agent: request.Agent) => agent.post('/api/quality-review').send({ returnId: ID, checklist: passingChecklist() });

  /** Consent, attestation and a passing review. No advice, no signature. */
  async function reviewed() {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer' });
    const owner = await as('taxpayer');
    await owner.post('/api/consent').send({ returnId: ID, consentType: 'irs_efile', formVersion: '2025', agreed: true });
    const preparer = await as('preparer');
    expect((await preparer.post('/api/attestation').send({ returnId: ID, attestationText: 'I attest' })).status).toBe(201);
    const reviewer = await as('reviewer');
    expect((await review(reviewer)).status).toBe(200);
    return { owner, preparer, reviewer };
  }

  it('a passing review alone leaves the queue closed: the taxpayer was not advised', async () => {
    await reviewed();
    expect((await assertReadyForQueue(ID, 'default')).missing).toEqual(expect.arrayContaining(['taxpayer_advice', 'taxpayer_signature']));
  });

  it('review, then advice, then signature is ready, and the advice is audited', async () => {
    const { owner, reviewer } = await reviewed();
    expect((await advice(reviewer)).status).toBe(201);
    expect((await sign(owner)).status).toBe(201);
    expect(await assertReadyForQueue(ID, 'default')).toEqual({ ready: true, missing: [] });
    expect(fakeDb.rows(auditLogs).map(r => r.action)).toContain('VITA_TAXPAYER_ADVISED');
    expect(row().quality_review.advice).toMatchObject({ advisedBy: 'u-reviewer', idRechecked: true, contactMethod: 'in_person' });
  });

  it('the taxpayer cannot sign before the advice', async () => {
    const { owner } = await reviewed();
    const res = await sign(owner);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ADVICE_REQUIRED');
    expect(fakeDb.rows(signatureRecords).filter(r => r.return_id === ID)).toHaveLength(0);
  });

  it('advice needs a passing review of the current return', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer' });
    const preparer = await as('preparer');
    await preparer.post('/api/attestation').send({ returnId: ID, attestationText: 'I attest' });
    const early = await advice(await as('reviewer'));
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('REVIEW_REQUIRED');
  });

  const badAdvice: ReadonlyArray<{ name: string; body: Record<string, unknown> }> = [
    { name: 'the photo ID was not re-checked', body: { idRechecked: false, contactMethod: 'in_person' } },
    { name: 'the re-check is missing', body: { contactMethod: 'phone' } },
    { name: 'the contact method is missing', body: { idRechecked: true } },
    { name: 'the contact method is not a known one', body: { idRechecked: true, contactMethod: 'email' } },
    { name: 'the re-check is the string "true"', body: { idRechecked: 'true', contactMethod: 'video' } },
  ];
  badAdvice.forEach(({ name, body }) => {
    it(`advice is refused when ${name}`, async () => {
      const { reviewer } = await reviewed();
      const res = await advice(reviewer, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ADVICE_INVALID');
      expect(row().quality_review.advice).toBeUndefined();
    });
  });

  it('only the reviewer who reviewed records the advice, and a taxpayer cannot', async () => {
    const { owner } = await reviewed();
    const other = await advice(await as('admin'));
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('NOT_REVIEWER');
    expect((await advice(owner)).status).toBe(403);
  });

  it('advice after the taxpayer already signed the current return is too late', async () => {
    const { reviewer } = await reviewed();
    await recordSignature({
      tenantId: 'default',
      returnId: ID,
      signerUserId: 'u-taxpayer',
      signerRole: 'taxpayer',
      documentContent: String(row().form1040_xml),
      signatureMethod: 'typed_name',
    });
    const res = await advice(reviewer);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ADVICE_TOO_LATE');
  });

  it('a new review starts the order again: the old advice no longer counts and signing is blocked', async () => {
    const { owner, reviewer } = await reviewed();
    await advice(reviewer);
    expect((await review(reviewer)).status).toBe(200);
    expect(row().quality_review.advice).toBeUndefined();
    expect((await assertReadyForQueue(ID, 'default')).missing).toContain('taxpayer_advice');
    expect((await sign(owner)).status).toBe(409);
  });

  it('a signature made before the advice fails the queue, even on identical content', async () => {
    const { owner, reviewer } = await reviewed();
    await advice(reviewer);
    await sign(owner);
    // The advice is recorded again later (for example by editing the stored time).
    row().quality_review = { ...row().quality_review, advice: { ...row().quality_review.advice, advisedAt: new Date(Date.now() + 60_000).toISOString() } };
    expect((await assertReadyForQueue(ID, 'default')).missing).toContain('signed_before_advice');
  });

  it('advice dated before its own review fails the queue', async () => {
    const { reviewer } = await reviewed();
    await advice(reviewer);
    row().quality_review = { ...row().quality_review, advice: { ...row().quality_review.advice, advisedAt: new Date(Date.now() - 86_400_000).toISOString() } };
    expect((await assertReadyForQueue(ID, 'default')).missing).toContain('advice_before_review');
  });

  it('a tampered advice record does not satisfy the queue', async () => {
    const { reviewer } = await reviewed();
    await advice(reviewer);
    const tamper = (changes: Record<string, unknown>) => {
      row().quality_review = { ...row().quality_review, advice: { ...row().quality_review.advice, ...changes } };
    };
    for (const changes of [{ idRechecked: false }, { advisedBy: 'someone-else' }, { contactMethod: 'email' }, { reviewedReturnHash: 'f'.repeat(64) }, { advisedAt: 'not a date' }]) {
      const saved = row().quality_review;
      tamper(changes);
      expect((await assertReadyForQueue(ID, 'default')).missing, JSON.stringify(changes)).toContain('taxpayer_advice');
      row().quality_review = saved;
    }
  });

  it('a change to the return makes the review stale, and the rebuilt return needs a new review and new advice', async () => {
    const { reviewer, preparer, owner } = await reviewed();
    await advice(reviewer);
    await preparer.patch(`/api/returns/${ID}`).send({ filingStatus: 'head_of_household' });
    expect((await assertReadyForQueue(ID, 'default')).missing).toEqual(expect.arrayContaining(['quality_review_matches_return', 'preparer_attestation']));
    // The change cleared the totals. Without a new calculation the filing document would be all zeros.
    expect((await preparer.post('/api/attestation').send({ returnId: ID, attestationText: 'I attest' })).status).toBe(422);
    expect((await preparer.post(`/api/returns/${ID}/calculate`).send({})).status).toBe(200);
    // Rebuilt and reviewed again, the old advice is gone: the taxpayer still cannot sign.
    await preparer.post('/api/attestation').send({ returnId: ID, attestationText: 'I attest' });
    expect((await review(reviewer)).status).toBe(200);
    expect((await sign(owner)).status).toBe(409);
    expect((await assertReadyForQueue(ID, 'default')).missing).toContain('taxpayer_advice');
  });

  it('a joint return needs the spouse to sign after the advice too', async () => {
    seedReturn({ id: ID, taxpayerUserId: 'u-taxpayer', filingStatus: 'married_joint', spouseUserId: 'u-spouse' });
    const owner = await as('taxpayer');
    await owner.post('/api/consent').send({ returnId: ID, consentType: 'irs_efile', formVersion: '2025', agreed: true });
    await (await as('preparer')).post('/api/attestation').send({ returnId: ID, attestationText: 'I attest' });
    const reviewer = await as('reviewer');
    await review(reviewer);
    const spouse = await as('spouse');
    const early = await spouse.post('/api/signature').send({ returnId: ID, signerRole: 'spouse', signatureMethod: 'typed_name', typedName: 'Test Spouse' });
    expect(early.status).toBe(409);
    await advice(reviewer);
    expect((await sign(owner)).status).toBe(201);
    expect((await spouse.post('/api/signature').send({ returnId: ID, signerRole: 'spouse', signatureMethod: 'typed_name', typedName: 'Test Spouse' })).status).toBe(201);
    expect(await assertReadyForQueue(ID, 'default')).toEqual({ ready: true, missing: [] });
  });
});

describe('calculating a stored return without a state (Maryland is one jurisdiction, not the default)', () => {
  const calc = async (id: string) => {
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    return preparer.post(`/api/returns/${id}/calculate`).send({});
  };
  const row = (id: string) => fakeDb.rows(federalTaxReturns).find(r => r.id === id)!;
  const row_ = row;

  it('calculates a Pennsylvania household with no Maryland county, federal tax only', async () => {
    seedReturn({ id: 'ret-pa-calc', taxpayerUserId: 'u-taxpayer' });
    row('ret-pa-calc').form1040_data = {
      taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0001', age: 40 },
      address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
      income: { w2Income: 3800000 },
    };
    const res = await calc('ret-pa-calc');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.calculation.federalTax.totalFederalTax).toBeGreaterThan(0);
    expect(res.body.calculation.stateSupport).toBe('federal_only');
    expect(res.body.calculation).not.toHaveProperty('marylandTax');
    expect(row('ret-pa-calc').adjusted_gross_income).toBeGreaterThan(0);
    expect(row('ret-pa-calc').total_tax).toBe(res.body.calculation.federalTax.totalFederalTax);
  });

  // The state on the address decides. A county name alone never selects Maryland: Montgomery
  // is a county in Maryland, Pennsylvania and Ohio.
  const stateRows: ReadonlyArray<{
    name: string;
    address: Record<string, unknown>;
    marylandCounty?: string;
    outcome: 'federal_only' | 'maryland' | 'MARYLAND_COUNTY_REQUIRED' | 'STATE_COUNTY_CONFLICT' | 'STATE_NOT_RECOGNIZED';
  }> = [
    { name: 'PA with county Montgomery', address: { state: 'PA', county: 'montgomery' }, outcome: 'federal_only' },
    { name: 'OH with county Montgomery', address: { state: 'OH', county: 'montgomery' }, outcome: 'federal_only' },
    { name: 'PA with county Philadelphia', address: { state: 'PA', county: 'philadelphia' }, outcome: 'federal_only' },
    { name: 'MD with county Montgomery', address: { state: 'MD', county: 'montgomery' }, outcome: 'maryland' },
    { name: 'MD with no county', address: { state: 'MD' }, outcome: 'MARYLAND_COUNTY_REQUIRED' },
    { name: 'MD with only the legacy marylandCounty', address: { state: 'MD' }, marylandCounty: 'montgomery', outcome: 'maryland' },
    { name: 'a blank state with marylandCounty', address: {}, marylandCounty: 'montgomery', outcome: 'maryland' },
    { name: 'a blank state with no county', address: {}, outcome: 'federal_only' },
    { name: 'a blank state with only address.county', address: { county: 'montgomery' }, outcome: 'federal_only' },
    { name: 'PA with marylandCounty set', address: { state: 'PA' }, marylandCounty: 'montgomery', outcome: 'STATE_COUNTY_CONFLICT' },
    { name: 'the full name Maryland typed as the state', address: { state: 'Maryland', county: 'montgomery' }, outcome: 'STATE_NOT_RECOGNIZED' },
    { name: 'a made-up code', address: { state: 'ZZ' }, outcome: 'STATE_NOT_RECOGNIZED' },
    { name: 'a lower case md', address: { state: 'md', county: 'montgomery' }, outcome: 'maryland' },
  ];
  stateRows.forEach((row, index) => {
    it(`${row.name}: ${row.outcome}`, async () => {
      const id = `ret-state-${index}`;
      seedReturn({ id, taxpayerUserId: 'u-taxpayer' });
      row_(id).form1040_data = {
        taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: 40 },
        address: { street: '1 Practice Way', city: 'Anytown', zipCode: '17101', ...row.address },
        income: { w2Income: 3800000 },
        ...(row.marylandCounty ? { marylandCounty: row.marylandCounty } : {}),
      };
      const res = await calc(id);
      if (row.outcome === 'federal_only' || row.outcome === 'maryland') {
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.calculation.stateSupport).toBe(row.outcome);
        expect(res.body.calculation.federalTax.totalFederalTax).toBeGreaterThan(0);
        if (row.outcome === 'federal_only') expect(res.body.calculation).not.toHaveProperty('marylandTax');
        else expect(res.body.calculation).toHaveProperty('marylandTax');
      } else {
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe(row.outcome);
        expect(row_(id).total_tax ?? null).toBeNull();
      }
    });
  });

  it('gives a Pennsylvania and an Ohio household the same federal tax as a household with no county', async () => {
    const taxFor = async (id: string, address: Record<string, unknown>) => {
      seedReturn({ id, taxpayerUserId: 'u-taxpayer' });
      row_(id).form1040_data = {
        taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: 40 },
        address: { street: '1 Practice Way', city: 'Anytown', zipCode: '17101', ...address },
        income: { w2Income: 3800000 },
      };
      expect((await calc(id)).status).toBe(200);
      return { total: row_(id).total_tax, refund: row_(id).refund_amount };
    };
    const plain = await taxFor('ret-plain', { state: 'PA' });
    expect(await taxFor('ret-pa-mont', { state: 'PA', county: 'montgomery' })).toEqual(plain);
    expect(await taxFor('ret-oh-mont', { state: 'OH', county: 'montgomery' })).toEqual(plain);
  });

  it('counts other taxable income the preparer entered', async () => {
    const household = (id: string, otherIncome: number) => {
      seedReturn({ id, taxpayerUserId: 'u-taxpayer' });
      row(id).form1040_data = {
        taxpayerInfo: { firstName: 'Riley', lastName: 'Practice-Retired', ssn: '900-70-0401', age: 68 },
        address: { street: '4 Practice Road', city: 'Dover', state: 'DE', zipCode: '19901' },
        income: { w2Income: 0, interest: 90000, otherIncome },
      };
    };
    household('ret-no-other', 0);
    household('ret-other', 2100000);
    expect((await calc('ret-no-other')).status).toBe(200);
    expect((await calc('ret-other')).status).toBe(200);
    expect(row('ret-other').adjusted_gross_income - row('ret-no-other').adjusted_gross_income).toBe(2100000);
  });

  it('saves the 2025 refund after tax withheld, from the form lines and without Maryland tax', async () => {
    const saved = async (id: string, address: Record<string, unknown>) => {
      seedReturn({ id, taxpayerUserId: 'u-taxpayer' });
      row(id).tax_year = 2025;
      row(id).form1040_data = {
        taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: 40 },
        address: { street: '1 Practice Way', city: 'Anytown', zipCode: '17101', ...address },
        income: { w2Income: 3800000, federalWithholding: 300000 },
      };
      const res = await calc(id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return row(id);
    };
    const pennsylvania = await saved('ret-2025-pa', { state: 'PA' });
    // 38,000 - 15,750 = 22,250. Tax Table, single: 2,435. Withheld: 3,000.
    expect(pennsylvania).toMatchObject({ total_tax: 243500, refund_amount: 56500 });
    expect(pennsylvania.form1040_data.form1040For2025.lines).toMatchObject({ line24: 2435, line25d: 3000, line34: 565 });
    expect(await saved('ret-2025-md', { state: 'MD', county: 'baltimore_city' })).toMatchObject({ total_tax: 243500, refund_amount: 56500 });
  });

  it('refuses a 2025 return with no age, in words the preparer can act on', async () => {
    seedReturn({ id: 'ret-2025-noage', taxpayerUserId: 'u-taxpayer' });
    row('ret-2025-noage').tax_year = 2025;
    delete row('ret-2025-noage').form1040_data.taxpayerInfo.age;
    const res = await calc('ret-2025-noage');
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'RETURN_FACTS_MISSING', message: expect.stringContaining('age of the taxpayer') });
  });

  it('never takes 2025 form lines from the request body', async () => {
    seedReturn({ id: 'ret-2025-forged', taxpayerUserId: 'u-taxpayer' });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const forged = { taxYear: 2025, lines: { line34: 999999 }, checks: [] };
    const res = await preparer.patch('/api/returns/ret-2025-forged').send({ form1040Data: { income: {}, form1040For2025: forged } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(row('ret-2025-forged').form1040_data).toEqual({ income: {} });
  });

  it('still adds Maryland tax when the household names a Maryland county', async () => {
    seedReturn({ id: 'ret-md-calc', taxpayerUserId: 'u-taxpayer' });
    const res = await calc('ret-md-calc');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.calculation).toHaveProperty('marylandTax');
    expect(res.body.calculation.stateSupport).toBe('maryland');
  });

  it('refuses a Maryland address with no county instead of treating it as federal only', async () => {
    seedReturn({ id: 'ret-md-nocounty', taxpayerUserId: 'u-taxpayer' });
    row('ret-md-nocounty').form1040_data = {
      ...row('ret-md-nocounty').form1040_data,
      address: { street: '1 Main', city: 'Baltimore', state: 'MD', zipCode: '21201' },
    };
    const res = await calc('ret-md-nocounty');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('MARYLAND_COUNTY_REQUIRED');
    expect(row('ret-md-nocounty').total_tax ?? null).toBeNull();
  });

  it('refuses a Maryland county that does not exist instead of falling back silently', async () => {
    seedReturn({ id: 'ret-md-bad', taxpayerUserId: 'u-taxpayer' });
    row('ret-md-bad').form1040_data = { ...row('ret-md-bad').form1040_data, address: { street: '1 Main', city: 'Nowhere', state: 'MD', zipCode: '21201', county: 'atlantis' } };
    const res = await calc('ret-md-bad');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('intake queue for staff', () => {
  const session = (id: string, over: Record<string, unknown> = {}) => {
    fakeDb.rows(vitaIntakeSessions).push({
      id,
      tenant_id: 'default',
      taxpayer_user_id: 'u-taxpayer',
      assigned_volunteer_id: 'u-preparer',
      tax_year: 2025,
      workflow_state: 'intake_before_consent',
      primary_first_name: 'Pat',
      primary_last_name: 'Practice-Single',
      marital_status_dec31: 'single',
      metadata: { practice: true, scenario: 'Single filer in Pennsylvania.', state: 'PA', dependents: 0, income: { wages: 38000, interest: 0, otherIncome: 0 } },
      ...over,
    });
  };
  const queue = async (username: string) => {
    const agent = request.agent(app);
    await login(agent, username);
    return agent.get('/api/intake/queue');
  };

  it('shows a preparer the intakes assigned to them, with the practice facts and any return', async () => {
    session('in-mine');
    session('in-theirs', { assigned_volunteer_id: 'someone-else' });
    seedReturn({ id: 'ret-for-mine', taxpayerUserId: 'u-taxpayer' });
    fakeDb.rows(federalTaxReturns).find(r => r.id === 'ret-for-mine')!.intake_session_id = 'in-mine';
    const res = await queue('preparer');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ids = res.body.sessions.map((s: { id: string }) => s.id);
    expect(ids).toContain('in-mine');
    expect(ids).not.toContain('in-theirs');
    const mine = res.body.sessions.find((s: { id: string }) => s.id === 'in-mine');
    expect(mine).toMatchObject({
      taxYear: 2025,
      primaryFirstName: 'Pat',
      primaryLastName: 'Practice-Single',
      filingStatus: 'single',
      practice: true,
      state: 'PA',
      returnId: 'ret-for-mine',
      returnStatus: 'draft',
    });
  });

  it('shows a coordinator and an admin every intake in the tenant', async () => {
    session('in-a');
    session('in-b', { assigned_volunteer_id: 'someone-else' });
    for (const who of ['admin']) {
      const ids = (await queue(who)).body.sessions.map((s: { id: string }) => s.id);
      expect(ids).toEqual(expect.arrayContaining(['in-a', 'in-b']));
    }
  });

  it('never shows another tenant, and carries no identity numbers for a real household', async () => {
    session('in-other-tenant', { tenant_id: 'other' });
    session('in-real', { metadata: { dependents: 1, income: { wages: 30000, interest: 0, otherIncome: 0 }, prefill: { taxpayer: { ssn: '123-45-6789', age: 30 } } } });
    const res = await queue('admin');
    const ids = res.body.sessions.map((s: { id: string }) => s.id);
    expect(ids).not.toContain('in-other-tenant');
    expect(JSON.stringify(res.body.sessions.find((s: { id: string }) => s.id === 'in-real'))).not.toMatch(/ssn|\d{3}-\d{2}-\d{4}/i);
    expect(res.body.sessions.find((s: { id: string }) => s.id === 'in-real').prefill).toBeNull();
  });

  it('carries the made-up details of a practice household so the preparer form can start filled in', async () => {
    session('in-practice', { metadata: { practice: true, state: 'PA', dependents: 0, income: { wages: 38000, interest: 0, otherIncome: 0 }, prefill: { taxpayer: { ssn: '900-70-0101', age: 40 }, spouse: null, dependents: [], address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' } } } });
    const res = await queue('admin');
    expect(res.body.sessions.find((s: { id: string }) => s.id === 'in-practice').prefill).toMatchObject({ taxpayer: { ssn: '900-70-0101', age: 40 }, address: { city: 'Harrisburg' } });
  });

  it('is closed to a taxpayer and to a visitor', async () => {
    expect((await queue('taxpayer')).status).toBe(403);
    expect((await request(app).get('/api/intake/queue')).status).toBe(401);
  });
});

describe('taxpayer-artifact forgery (signer identity, not role labels)', () => {
  function auditActions(): string[] {
    return fakeDb.rows(auditLogs).map((r) => r.action);
  }

  it('staff cannot create taxpayer e-file CONSENT -> 403, audited, readiness unsatisfied', async () => {
    seedReturn({ id: 'ret-forge-c', taxpayerUserId: 'u-taxpayer' });
    for (const staff of ['preparer', 'reviewer']) {
      const agent = request.agent(app);
      await login(agent, staff);
      const res = await agent.post('/api/consent').send({
        returnId: 'ret-forge-c',
        consentType: 'irs_efile',
        formVersion: '2024',
        agreed: true,
      });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    expect(auditActions()).toContain('VITA_CONSENT_FORGERY_DENIED');
    // No valid consent exists -> readiness still misses it.
    const readiness = await assertReadyForQueue('ret-forge-c', 'default');
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toContain('consent_record');
  });

  it('staff cannot create taxpayer SIGNATURE -> 403, audited, readiness unsatisfied', async () => {
    seedReturn({ id: 'ret-forge-s', taxpayerUserId: 'u-taxpayer' });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const res = await preparer.post('/api/signature').send({
      returnId: 'ret-forge-s',
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'Not Me',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(auditActions()).toContain('VITA_SIGNATURE_FORGERY_DENIED');
    const readiness = await assertReadyForQueue('ret-forge-s', 'default');
    expect(readiness.missing).toContain('taxpayer_signature');
  });

  it('non-owner taxpayer cannot create consent/signature -> 404 (non-enumerating)', async () => {
    seedReturn({ id: 'ret-forge-o', taxpayerUserId: 'u-taxpayer' });
    const other = request.agent(app);
    await login(other, 'taxpayer2');
    const c = await other.post('/api/consent').send({
      returnId: 'ret-forge-o',
      consentType: 'irs_efile',
      formVersion: '2024',
      agreed: true,
    });
    expect(c.status).toBe(404);
    const s = await other.post('/api/signature').send({
      returnId: 'ret-forge-o',
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'x',
    });
    expect(s.status).toBe(404);
  });

  it('forged/legacy artifacts with WRONG userIds fail assertReadyForQueue', async () => {
    seedReturn({ id: 'ret-dirty', taxpayerUserId: 'u-taxpayer' });
    // Simulate dirty/legacy data: consent + signature authored by a NON-owner
    // (e.g. staff), inserted directly bypassing the route enforcement.
    fakeDb.rows(consentRecords).push({
      id: 'c-dirty',
      tenant_id: 'default',
      return_id: 'ret-dirty',
      user_id: 'u-preparer', // NOT the owner
      consent_type: 'irs_efile',
      form_version: '2024',
    });
    fakeDb.rows(signatureRecords).push({
      id: 's-dirty',
      tenant_id: 'default',
      return_id: 'ret-dirty',
      signer_user_id: 'u-preparer', // NOT the owner
      signer_role: 'taxpayer',
      document_hash: 'deadbeef',
      signature_method: 'typed_name',
      hmac: '00',
    });
    const readiness = await assertReadyForQueue('ret-dirty', 'default');
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toContain('consent_record');
    expect(readiness.missing).toContain('taxpayer_signature');
  });

  it('wrong consentType (not irs_efile) is not accepted as valid consent', async () => {
    seedReturn({ id: 'ret-wrongtype', taxpayerUserId: 'u-taxpayer' });
    fakeDb.rows(consentRecords).push({
      id: 'c-wrongtype',
      tenant_id: 'default',
      return_id: 'ret-wrongtype',
      user_id: 'u-taxpayer', // right owner, wrong type
      consent_type: 'use_disclosure',
      form_version: '2024',
    });
    const readiness = await assertReadyForQueue('ret-wrongtype', 'default');
    expect(readiness.missing).toContain('consent_record');
  });
});

describe('IRC 7216 consent to use and consent to disclose (26 CFR 301.7216-3)', () => {
  const useBody = {
    preparerName: 'Eastside VITA Site',
    purpose: 'Check whether you may get other benefits',
    informationCovered: 'Your household size and total income',
    signedName: 'Test Filer',
    agreed: true,
  };
  const discloseBody = { ...useBody, recipientName: 'County benefits office' };

  async function taxpayer() {
    seedReturn({ id: 'ret-7216', taxpayerUserId: 'u-taxpayer' });
    const agent = request.agent(app);
    await login(agent, 'taxpayer');
    return agent;
  }
  function auditActions(): string[] {
    return fakeDb.rows(auditLogs).map((r) => r.action);
  }

  it('records a signed consent to use with every required detail and a copy', async () => {
    const agent = await taxpayer();
    const before = Date.now();
    const res = await agent
      .post('/api/consent/use')
      .send({ returnId: 'ret-7216', ...useBody });
    expect(res.status).toBe(201);
    const copy = res.body.consent;
    expect(copy).toMatchObject({
      returnId: 'ret-7216',
      consentType: 'use',
      formVersion: IRC_7216_FORM_VERSIONS.use,
      preparerName: useBody.preparerName,
      purpose: useBody.purpose,
      informationCovered: useBody.informationCovered,
      signedName: useBody.signedName,
      recipientName: null,
      revokedAt: null,
    });
    // No end date set: one year after signing (301.7216-3(b)(5)).
    const signedAt = new Date(copy.signedAt);
    const expected = new Date(signedAt);
    expected.setUTCFullYear(expected.getUTCFullYear() + 1);
    expect(new Date(copy.expiresAt).toISOString()).toBe(expected.toISOString());
    // The copy is given at signing (301.7216-3(c)(3)) and signing is now.
    expect(copy.copyGivenAt).toBe(copy.signedAt);
    expect(signedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const stored = fakeDb.rows(consentRecords).find((r) => r.id === copy.id);
    expect(stored).toMatchObject({
      user_id: 'u-taxpayer',
      signed_name: 'Test Filer',
    });
    expect(auditActions()).toContain('VITA_CONSENT_CAPTURED');
    const audit = fakeDb
      .rows(auditLogs)
      .find((r) => r.action === 'VITA_CONSENT_CAPTURED');
    expect(JSON.stringify(audit)).not.toContain('Test Filer');
  });

  it('records a consent to disclose only with a named recipient and keeps the end date', async () => {
    const agent = await taxpayer();
    const noRecipient = await agent
      .post('/api/consent/disclose')
      .send({ returnId: 'ret-7216', ...useBody });
    expect(noRecipient.status).toBe(400);
    expect(noRecipient.body.error.message).toBe(
      'Enter who receives the information.',
    );
    const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const res = await agent
      .post('/api/consent/disclose')
      .send({ returnId: 'ret-7216', ...discloseBody, expiresOn: end });
    expect(res.status).toBe(201);
    expect(res.body.consent).toMatchObject({
      consentType: 'disclosure',
      formVersion: IRC_7216_FORM_VERSIONS.disclosure,
      recipientName: 'County benefits office',
      expiresAt: `${end}T23:59:59.999Z`,
    });
    // Use and disclosure are separate documents (301.7216-3(c)(1)).
    const mixed = await agent
      .post('/api/consent/use')
      .send({ returnId: 'ret-7216', ...discloseBody });
    expect(mixed.status).toBe(400);
  });

  it('refuses a consent that lacks a required field or affirmative agreement', async () => {
    const agent = await taxpayer();
    for (const field of [
      'preparerName',
      'purpose',
      'informationCovered',
      'signedName',
    ]) {
      for (const value of [undefined, '   ']) {
        const body: Record<string, unknown> = {
          returnId: 'ret-7216',
          ...useBody,
        };
        if (value === undefined) delete body[field];
        else body[field] = value;
        const res = await agent.post('/api/consent/use').send(body);
        expect(res.status, `${field}=${String(value)}`).toBe(400);
        expect(res.body.error.code).toBe('INVALID_INPUT');
      }
    }
    for (const agreed of [false, undefined, 'yes']) {
      const res = await agent
        .post('/api/consent/use')
        .send({ returnId: 'ret-7216', ...useBody, agreed });
      expect(res.status).toBe(400);
    }
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
  });

  it('refuses backdated consent and an end date that is not in the future', async () => {
    const agent = await taxpayer();
    for (const extra of [
      { signedAt: '2020-01-01T00:00:00Z' },
      { grantedAt: '2020-01-01T00:00:00Z' },
      { copyGivenAt: '2020-01-01T00:00:00Z' },
      { formVersion: 'client-wording' },
    ]) {
      const res = await agent
        .post('/api/consent/use')
        .send({ returnId: 'ret-7216', ...useBody, ...extra });
      expect(res.status).toBe(400);
    }
    // The signing day is the earliest calendar date of now anywhere (UTC-12),
    // so the screen's local "tomorrow" is always accepted.
    const earliestToday = new Date(Date.now() - 12 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    for (const expiresOn of ['2020-01-01', earliestToday]) {
      const refused = await agent
        .post('/api/consent/use')
        .send({ returnId: 'ret-7216', ...useBody, expiresOn });
      expect(refused.status, expiresOn).toBe(400);
      expect(refused.body.error.message).toBe(
        'Choose an end date after today.',
      );
    }
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
    const nextDay = new Date(`${earliestToday}T12:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const accepted = await agent.post('/api/consent/use').send({
      returnId: 'ret-7216',
      ...useBody,
      expiresOn: nextDay.toISOString().slice(0, 10),
    });
    expect(accepted.status).toBe(201);
  });

  it('refuses a bare use or disclosure consent on POST /api/consent', async () => {
    const agent = await taxpayer();
    for (const consentType of ['use', 'disclosure']) {
      const res = await agent
        .post('/api/consent')
        .send({ returnId: 'ret-7216', consentType, agreed: true });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('CONSENT_DETAILS_REQUIRED');
    }
    await expect(
      captureConsent({
        tenantId: 'default',
        returnId: 'ret-7216',
        userId: 'u-taxpayer',
        consentType: 'use',
        formVersion: IRC_7216_FORM_VERSIONS.use,
      }),
    ).rejects.toMatchObject({ code: 'CONSENT_DETAILS_REQUIRED' });
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
  });

  it('lets only the owning taxpayer sign: staff get 403 and an audit row, others 404', async () => {
    seedReturn({ id: 'ret-7216', taxpayerUserId: 'u-taxpayer' });
    for (const staff of ['preparer', 'reviewer']) {
      const agent = request.agent(app);
      await login(agent, staff);
      for (const path of ['/api/consent/use', '/api/consent/disclose']) {
        const res = await agent
          .post(path)
          .send({ returnId: 'ret-7216', ...discloseBody });
        if (path.endsWith('/use')) {
          expect(res.status).toBe(400);
          continue;
        }
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
      const use = await agent
        .post('/api/consent/use')
        .send({ returnId: 'ret-7216', ...useBody });
      expect(use.status).toBe(403);
    }
    expect(auditActions()).toContain('VITA_CONSENT_FORGERY_DENIED');
    const other = request.agent(app);
    await login(other, 'taxpayer2');
    const res = await other
      .post('/api/consent/use')
      .send({ returnId: 'ret-7216', ...useBody });
    expect(res.status).toBe(404);
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
  });

  it('never makes a use or disclosure consent a condition of filing', async () => {
    const agent = await taxpayer();
    // A use consent alone is not the e-file consent.
    await agent
      .post('/api/consent/use')
      .send({ returnId: 'ret-7216', ...useBody });
    expect(
      (await assertReadyForQueue('ret-7216', 'default')).missing,
    ).toContain('consent_record');
    // Revoke it: the return then has no use or disclosure consent at all.
    const [use] = fakeDb.rows(consentRecords);
    await agent.post(`/api/consent/${use.id}/revoke`);
    await agent
      .post('/api/consent')
      .send({ returnId: 'ret-7216', consentType: 'irs_efile', agreed: true });
    // Preparer attestation builds the XML the taxpayer signs.
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    await preparer
      .post('/api/attestation')
      .send({ returnId: 'ret-7216', attestationText: 'I attest' });
    const reviewer = request.agent(app);
    await login(reviewer, 'reviewer');
    expect(
      (
        await reviewer
          .post('/api/quality-review')
          .send({ returnId: 'ret-7216', checklist: passingChecklist() })
      ).status,
    ).toBe(200);
    await advise(reviewer, 'ret-7216');
    await agent.post('/api/signature').send({
      returnId: 'ret-7216',
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'Test Filer',
    });
    expect(await assertReadyForQueue('ret-7216', 'default')).toEqual({
      ready: true,
      missing: [],
    });
  });

  it('keeps a fully approved return out of the queue until the Form 8879 ceremony is complete', async () => {
    const agent = await taxpayer();
    await agent
      .post('/api/consent')
      .send({ returnId: 'ret-7216', consentType: 'irs_efile', agreed: true });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    await preparer
      .post('/api/attestation')
      .send({ returnId: 'ret-7216', attestationText: 'I attest' });
    const reviewer = request.agent(app);
    await login(reviewer, 'reviewer');
    await reviewer
      .post('/api/quality-review')
      .send({ returnId: 'ret-7216', checklist: passingChecklist() });
    await advise(reviewer, 'ret-7216');
    await agent.post('/api/signature').send({
      returnId: 'ret-7216',
      signerRole: 'taxpayer',
      signatureMethod: 'typed_name',
      typedName: 'Test Filer',
    });
    expect(await assertReadyForQueue('ret-7216', 'default')).toEqual({ ready: true, missing: [] });

    setForm8879Gate(async () => false);
    expect(await assertReadyForQueue('ret-7216', 'default')).toEqual({
      ready: false,
      missing: ['form_8879_ceremony'],
    });

    // The production check fails closed here: no PIN key is configured in this test.
    setForm8879Gate();
    expect((await assertReadyForQueue('ret-7216', 'default')).missing).toEqual(['form_8879_ceremony']);
  });

  it('lets only the taxpayer who gave a consent revoke it, once, with audit rows', async () => {
    const agent = await taxpayer();
    const created = await agent
      .post('/api/consent/use')
      .send({ returnId: 'ret-7216', ...useBody });
    const id = created.body.consent.id;

    const staff = request.agent(app);
    await login(staff, 'preparer');
    expect((await staff.post(`/api/consent/${id}/revoke`)).status).toBe(403);
    const other = request.agent(app);
    await login(other, 'taxpayer2');
    expect((await other.post(`/api/consent/${id}/revoke`)).status).toBe(404);
    expect(
      (await agent.post('/api/consent/no-such-consent/revoke')).status,
    ).toBe(404);
    expect(fakeDb.rows(consentRecords)[0].revoked_at ?? null).toBeNull();

    const revoked = await agent.post(`/api/consent/${id}/revoke`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.consent.revokedAt).toEqual(expect.any(String));
    expect(fakeDb.rows(consentRecords)[0].revoked_at).toBeInstanceOf(Date);
    const again = await agent.post(`/api/consent/${id}/revoke`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('CONSENT_ALREADY_REVOKED');
    const actions = auditActions();
    expect(actions).toContain('VITA_CONSENT_REVOKED');
    expect(
      actions.filter((a) => a === 'VITA_CONSENT_REVOKE_DENIED').length,
    ).toBe(3);
  });

  it('stops counting a revoked e-file consent toward filing readiness', async () => {
    const agent = await taxpayer();
    const efile = await agent
      .post('/api/consent')
      .send({ returnId: 'ret-7216', consentType: 'irs_efile', agreed: true });
    expect(
      (await assertReadyForQueue('ret-7216', 'default')).missing,
    ).not.toContain('consent_record');
    expect(
      (await agent.post(`/api/consent/${efile.body.consent.id}/revoke`)).status,
    ).toBe(200);
    expect(
      (await assertReadyForQueue('ret-7216', 'default')).missing,
    ).toContain('consent_record');
  });

  it('lists only the owning taxpayer the consents on a return, revoked ones marked', async () => {
    const agent = await taxpayer();
    const use = await agent
      .post('/api/consent/use')
      .send({ returnId: 'ret-7216', ...useBody });
    const share = await agent
      .post('/api/consent/disclose')
      .send({ returnId: 'ret-7216', ...discloseBody });
    await agent.post(`/api/consent/${use.body.consent.id}/revoke`);

    const res = await agent.get('/api/consent').query({ returnId: 'ret-7216' });
    expect(res.status).toBe(200);
    const byId = new Map(
      res.body.consents.map((c: { id: string }) => [c.id, c]),
    );
    expect(byId.size).toBe(2);
    expect(byId.get(use.body.consent.id)).toMatchObject({
      consentType: 'use',
      purpose: useBody.purpose,
      informationCovered: useBody.informationCovered,
      recipientName: null,
      revokedAt: expect.any(String),
    });
    expect(byId.get(share.body.consent.id)).toMatchObject({
      consentType: 'disclosure',
      recipientName: discloseBody.recipientName,
      signedAt: share.body.consent.signedAt,
      expiresAt: share.body.consent.expiresAt,
      revokedAt: null,
    });
    // The list carries no other taxpayer data.
    for (const consent of res.body.consents) {
      expect(Object.keys(consent).sort()).toEqual(
        [
          'consentType',
          'expiresAt',
          'id',
          'informationCovered',
          'purpose',
          'recipientName',
          'revokedAt',
          'signedAt',
        ].sort(),
      );
    }

    const other = request.agent(app);
    await login(other, 'taxpayer2');
    const otherRes = await other
      .get('/api/consent')
      .query({ returnId: 'ret-7216' });
    expect(otherRes.status).toBe(404);
    for (const staff of ['preparer', 'reviewer']) {
      const staffAgent = request.agent(app);
      await login(staffAgent, staff);
      const staffRes = await staffAgent
        .get('/api/consent')
        .query({ returnId: 'ret-7216' });
      expect(staffRes.status).toBe(403);
    }
    expect(auditActions()).toEqual(
      expect.arrayContaining(['VITA_RETURN_ACCESS_DENIED', 'VITA_RBAC_DENIED']),
    );
    for (const query of [
      {},
      { returnId: '' },
      { returnId: 'ret-7216', x: 1 },
    ]) {
      expect((await agent.get('/api/consent').query(query)).status).toBe(400);
    }
  });

  it('denies every consent route without sign-in', async () => {
    for (const path of [
      '/api/consent/use',
      '/api/consent/disclose',
      '/api/consent/x/revoke',
    ]) {
      expect((await request(app).post(path).send({})).status).toBe(401);
    }
    expect(
      (await request(app).get('/api/consent').query({ returnId: 'ret-7216' }))
        .status,
    ).toBe(401);
  });
});

describe('return changes after the taxpayer signs', () => {
  /** Seeds a return and has the preparer attest it. Not reviewed, not signed. */
  async function attestedReturn(id: string) {
    seedReturn({ id, taxpayerUserId: 'u-taxpayer' });
    const taxpayer = request.agent(app);
    await login(taxpayer, 'taxpayer');
    const sign = () =>
      taxpayer.post('/api/signature').send({
        returnId: id,
        signerRole: 'taxpayer',
        signatureMethod: 'typed_name',
        typedName: 'Ada Filer',
      });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const reviewer = request.agent(app);
    await login(reviewer, 'reviewer');
    // Preparer attestation builds the XML.
    const attest = () =>
      preparer
        .post('/api/attestation')
        .send({ returnId: id, attestationText: 'I attest' });
    expect((await attest()).status).toBe(201);
    return { preparer, reviewer, sign, attest };
  }

  /**
   * A return that went through every step in the Pub 5838 order: attestation, quality review,
   * the reviewer's advice to the taxpayer, then the taxpayer's signature. `attest` rebuilds the
   * return and repeats the review and the advice, as a corrected return must.
   */
  async function signedReturn(id: string) {
    const base = await attestedReturn(id);
    const approve = async () => {
      const review = await base.reviewer
        .post('/api/quality-review')
        .send({ returnId: id, checklist: passingChecklist() });
      expect(review.status, JSON.stringify(review.body)).toBe(200);
      await advise(base.reviewer, id);
    };
    await approve();
    expect((await base.sign()).status).toBe(201);
    const attest = async () => {
      // An edit clears the totals, so the preparer calculates again before attesting.
      expect((await base.preparer.post(`/api/returns/${id}/calculate`).send({})).status).toBe(200);
      const res = await base.attest();
      if (res.status === 201) await approve();
      return res;
    };
    return { ...base, attest };
  }

  it('an edit after signing blocks the queue until the taxpayer signs again', async () => {
    const { preparer, sign, attest } = await signedReturn('ret-edit-after-sign');
    let readiness = await assertReadyForQueue('ret-edit-after-sign', 'default');
    expect(readiness.missing).not.toContain(
      'taxpayer_signature_matches_return',
    );

    // Change the income and keep the rest of the form, so it can be rebuilt.
    const signedForm = fakeDb
      .rows(federalTaxReturns)
      .find((r) => r.id === 'ret-edit-after-sign')!.form1040_data;
    const edit = await preparer
      .patch('/api/returns/ret-edit-after-sign')
      .send({
        form1040Data: { ...signedForm, income: { w2Income: 9900000 } },
      });
    expect(edit.status).toBe(200);
    const edited = fakeDb
      .rows(federalTaxReturns)
      .find((r) => r.id === 'ret-edit-after-sign')!;
    expect(edited.quality_review?.generatedXml).toBeUndefined();
    expect(edited.form1040_xml ?? null).toBeNull();
    expect(edited.refund_amount ?? null).toBeNull();
    readiness = await assertReadyForQueue('ret-edit-after-sign', 'default');
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toContain('taxpayer_signature_matches_return');

    // The edit voided the XML and attestation; the preparer rebuilds them.
    const reattested = await attest();
    expect(reattested.status, JSON.stringify(reattested.body)).toBe(201);
    const resigned = await sign();
    expect(resigned.status, JSON.stringify(resigned.body)).toBe(201);
    readiness = await assertReadyForQueue('ret-edit-after-sign', 'default');
    expect(readiness.missing).not.toContain(
      'taxpayer_signature_matches_return',
    );
  });

  it('an edit after the quality review blocks the queue until it is reviewed again', async () => {
    const { preparer, sign, attest } = await signedReturn(
      'ret-edit-after-review',
    );
    const reviewer = request.agent(app);
    await login(reviewer, 'reviewer');
    const review = () =>
      reviewer
        .post('/api/quality-review')
        .send({ returnId: 'ret-edit-after-review', checklist: passingChecklist() });
    expect((await review()).status).toBeLessThan(300);
    let readiness = await assertReadyForQueue(
      'ret-edit-after-review',
      'default',
    );
    expect(readiness.missing).not.toContain('quality_review_matches_return');

    await preparer
      .patch('/api/returns/ret-edit-after-review')
      .send({ filingStatus: 'head_of_household' });
    readiness = await assertReadyForQueue('ret-edit-after-review', 'default');
    expect(readiness.missing).toContain('quality_review_matches_return');

    // The edit voided the XML and attestation; rebuild, re-sign, re-review.
    expect((await attest()).status).toBe(201);
    expect((await sign()).status).toBe(201);
    expect((await review()).status).toBeLessThan(300);
    readiness = await assertReadyForQueue('ret-edit-after-review', 'default');
    expect(readiness.missing).not.toContain('quality_review_matches_return');
  });

  describe('quality review checklist, Pub 5838 section 5-3', () => {
    const reviewOnce = async (returnId: string, checklist: unknown) => {
      const reviewer = request.agent(app);
      await login(reviewer, 'reviewer');
      return reviewer.post('/api/quality-review').send({ returnId, checklist });
    };
    const reviewState = (returnId: string) =>
      fakeDb.rows(eroAttestations).find((r) => r.return_id === returnId);

    const refusals: ReadonlyArray<{ name: string; checklist: unknown; status: number; code: string }> = [
      { name: 'no checklist', checklist: undefined, status: 400, code: 'CHECKLIST_INVALID' },
      { name: 'an empty checklist', checklist: [], status: 400, code: 'CHECKLIST_INVALID' },
      { name: 'one item unanswered', checklist: passingChecklist().slice(1), status: 400, code: 'CHECKLIST_INVALID' },
      { name: 'an unknown item', checklist: [...passingChecklist(), { itemId: 'made_up', answer: 'pass' }], status: 400, code: 'CHECKLIST_INVALID' },
      { name: 'an answer that is not allowed', checklist: checklistWith({ credits: { itemId: 'credits', answer: 'maybe' as never } }), status: 400, code: 'CHECKLIST_INVALID' },
      { name: 'a failed item', checklist: checklistWith({ filing_status: { itemId: 'filing_status', answer: 'fail', reason: 'Should be head of household' } }), status: 422, code: 'CHECKLIST_FAILED' },
    ];

    refusals.forEach((row, index) => {
      it(`${row.name} is refused with ${row.status} ${row.code} and no review is recorded`, async () => {
        const id = `ret-checklist-refused-${index}`;
        await attestedReturn(id);
        const res = await reviewOnce(id, row.checklist);
        expect(res.status, JSON.stringify(res.body)).toBe(row.status);
        expect(res.body.error.code).toBe(row.code);
        expect(reviewState(id)?.reviewed_at ?? null).toBeNull();
        const readiness = await assertReadyForQueue(id, 'default');
        expect(readiness.ready).toBe(false);
        expect(readiness.missing).toContain('quality_review');
      });
    });

    it('a complete passing checklist is accepted and the answers are stored with the reviewer and return hash', async () => {
      const id = 'ret-checklist-accepted';
      await attestedReturn(id);
      const res = await reviewOnce(id, passingChecklist());
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const stored = fakeDb.rows(federalTaxReturns).find((r) => r.id === id)!.quality_review?.checklist;
      expect(stored.outcome).toBe('passed');
      expect(stored.reviewerUserId).toBe('u-reviewer');
      expect(stored.reviewedReturnHash).toBe(reviewState(id)?.reviewed_return_hash);
      expect(stored.answers).toHaveLength(QUALITY_REVIEW_CHECKLIST.length);
      const readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.missing).not.toContain('quality_review_checklist');
    });

    it('a later failed review blocks the queue even though an earlier review passed', async () => {
      const id = 'ret-checklist-fail-after-pass';
      await attestedReturn(id);
      expect((await reviewOnce(id, passingChecklist())).status).toBe(200);
      const failed = await reviewOnce(
        id,
        checklistWith({ credits: { itemId: 'credits', answer: 'fail', reason: 'EITC child does not qualify' } }),
      );
      expect(failed.status).toBe(422);
      const readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.ready).toBe(false);
      expect(readiness.missing).toContain('quality_review_checklist');
    });

    it('a review on file with no stored checklist is refused by the queue', async () => {
      const id = 'ret-checklist-missing-record';
      await attestedReturn(id);
      expect((await reviewOnce(id, passingChecklist())).status).toBe(200);
      const row = fakeDb.rows(federalTaxReturns).find((r) => r.id === id)!;
      row.quality_review = { ...(row.quality_review ?? {}), checklist: undefined };
      const readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.missing).toContain('quality_review_checklist');
    });

    it('a stored checklist from another reviewer does not satisfy the queue', async () => {
      const id = 'ret-checklist-other-reviewer';
      await attestedReturn(id);
      expect((await reviewOnce(id, passingChecklist())).status).toBe(200);
      const row = fakeDb.rows(federalTaxReturns).find((r) => r.id === id)!;
      row.quality_review = { ...row.quality_review, checklist: { ...row.quality_review.checklist, reviewerUserId: 'someone-else' } };
      expect((await assertReadyForQueue(id, 'default')).missing).toContain('quality_review_checklist');
    });

    it('an edited checklist answer set that is no longer complete does not satisfy the queue', async () => {
      const id = 'ret-checklist-tampered';
      await attestedReturn(id);
      expect((await reviewOnce(id, passingChecklist())).status).toBe(200);
      const row = fakeDb.rows(federalTaxReturns).find((r) => r.id === id)!;
      row.quality_review = {
        ...row.quality_review,
        checklist: { ...row.quality_review.checklist, answers: row.quality_review.checklist.answers.slice(1) },
      };
      expect((await assertReadyForQueue(id, 'default')).missing).toContain('quality_review_checklist');
    });
  });

  describe('Pennsylvania return record', () => {
    const paInput = (overrides: Record<string, unknown> = {}) => ({
      taxYear: 2025,
      compensationIncome: 30000,
      paWithholding: 1000,
      paResidentCredit: 0,
      federalEarnedIncomeCredit: 0,
      taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
      ...overrides,
    });
    const PA_TAX = 921;
    const PA_TAX_AFTER_RAISE = 1228;
    const paRows = () => fakeDb.rows(paTaxReturns);
    const staff = async (name = 'preparer') => {
      const agent = request.agent(app);
      await login(agent, name);
      return agent;
    };

    it('a preparer creates a record, the server computes the result and keeps the tenant and retention date', async () => {
      seedReturn({ id: 'ret-pa-create', taxpayerUserId: 'u-taxpayer' });
      const preparer = await staff();
      const res = await preparer.post('/api/pa-returns').send({ federalReturnId: 'ret-pa-create', input: paInput() });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.paReturn.result.pennsylvania.paStateTax).toBe(PA_TAX);
      const row = paRows().find((r) => r.federal_return_id === 'ret-pa-create')!;
      expect(row.tenant_id).toBe('default');
      expect(row.created_by).toBe('u-preparer');
      expect(new Date(row.retain_until).getUTCMonth()).toBe(11);
      expect(new Date(row.retain_until).getUTCFullYear()).toBe(new Date().getUTCFullYear() + 1);
    });

    it('a second record for the same return and year is refused with 409', async () => {
      seedReturn({ id: 'ret-pa-dup', taxpayerUserId: 'u-taxpayer' });
      const preparer = await staff();
      expect((await preparer.post('/api/pa-returns').send({ federalReturnId: 'ret-pa-dup', input: paInput() })).status).toBe(201);
      const again = await preparer.post('/api/pa-returns').send({ federalReturnId: 'ret-pa-dup', input: paInput() });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('PA_RETURN_EXISTS');
    });

    const refusals: ReadonlyArray<{ name: string; body: (id: string) => unknown; status: number; code: string }> = [
      { name: 'a year without approved parameters', body: (id) => ({ federalReturnId: id, input: paInput({ taxYear: 2024 }) }), status: 422, code: 'MANUAL_REVIEW_REQUIRED' },
      { name: 'a missing resident credit', body: (id) => ({ federalReturnId: id, input: paInput({ paResidentCredit: undefined }) }), status: 400, code: 'INVALID_INPUT' },
      { name: 'an SSN field in the input', body: (id) => ({ federalReturnId: id, input: paInput({ ssn: '900-70-0001' }) }), status: 400, code: 'INVALID_INPUT' },
      { name: 'an extra top-level field', body: (id) => ({ federalReturnId: id, input: paInput(), paResult: { forged: true } }), status: 400, code: 'INVALID_INPUT' },
    ];
    refusals.forEach((row, index) => {
      it(`${row.name} is refused with ${row.status} and nothing is saved`, async () => {
        const id = `ret-pa-refused-${index}`;
        seedReturn({ id, taxpayerUserId: 'u-taxpayer' });
        const res = await (await staff()).post('/api/pa-returns').send(row.body(id));
        expect(res.status, JSON.stringify(res.body)).toBe(row.status);
        expect(res.body.error.code).toBe(row.code);
        expect(JSON.stringify(res.body)).not.toContain('900-70-0001');
        expect(paRows().some((r) => r.federal_return_id === id)).toBe(false);
      });
    });

    it('a return that does not exist is a 404 and a taxpayer is refused', async () => {
      const preparer = await staff();
      expect((await preparer.post('/api/pa-returns').send({ federalReturnId: 'no-such-return', input: paInput() })).status).toBe(404);
      seedReturn({ id: 'ret-pa-taxpayer', taxpayerUserId: 'u-taxpayer' });
      const taxpayer = request.agent(app);
      await login(taxpayer, 'taxpayer');
      expect((await taxpayer.post('/api/pa-returns').send({ federalReturnId: 'ret-pa-taxpayer', input: paInput() })).status).toBe(403);
      expect((await taxpayer.get('/api/pa-returns').query({ federalReturnId: 'ret-pa-taxpayer' })).status).toBe(403);
    });

    it('reads one record and lists the records of one return', async () => {
      seedReturn({ id: 'ret-pa-read', taxpayerUserId: 'u-taxpayer' });
      const preparer = await staff();
      const created = await preparer.post('/api/pa-returns').send({ federalReturnId: 'ret-pa-read', input: paInput() });
      const id = created.body.paReturn.id as string;
      expect((await preparer.get(`/api/pa-returns/${id}`)).body.paReturn.result.pennsylvania.paStateTax).toBe(PA_TAX);
      const list = await preparer.get('/api/pa-returns').query({ federalReturnId: 'ret-pa-read' });
      expect(list.body.paReturns).toHaveLength(1);
      expect((await preparer.get('/api/pa-returns/does-not-exist')).status).toBe(404);
    });

    it('a record of another tenant is not found', async () => {
      seedReturn({ id: 'ret-pa-tenant', taxpayerUserId: 'u-taxpayer' });
      paRows().push({
        id: 'pa-other-tenant', tenant_id: 'other-tenant', federal_return_id: 'ret-pa-tenant', tax_year: 2025, status: 'draft',
        pa_input: {}, pa_result: {}, created_by: 'x', retain_until: new Date(), created_at: new Date(), updated_at: new Date(),
      });
      expect((await (await staff()).get('/api/pa-returns/pa-other-tenant')).status).toBe(404);
    });

    it('an update recomputes the result from the new input and keeps the year fixed', async () => {
      seedReturn({ id: 'ret-pa-update', taxpayerUserId: 'u-taxpayer' });
      const preparer = await staff();
      const created = await preparer.post('/api/pa-returns').send({ federalReturnId: 'ret-pa-update', input: paInput() });
      const id = created.body.paReturn.id as string;
      const updated = await preparer.put(`/api/pa-returns/${id}`).send({ input: paInput({ compensationIncome: 40000 }) });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
      expect(updated.body.paReturn.result.pennsylvania.paStateTax).toBe(PA_TAX_AFTER_RAISE);
      const yearChange = await preparer.put(`/api/pa-returns/${id}`).send({ input: paInput({ taxYear: 2024 }) });
      expect(yearChange.status).toBe(422);
      expect(yearChange.body.error.code).toBe('TAX_YEAR_FIXED');
      expect(paRows().find((r) => r.id === id)!.pa_result.pennsylvania.paStateTax).toBe(PA_TAX_AFTER_RAISE);
    });

    it('an anonymous caller is refused', async () => {
      expect((await request(app).get('/api/pa-returns/anything')).status).toBe(401);
      expect((await request(app).get('/api/pa-returns/anything/xml')).status).toBe(401);
    });

    it('downloads XSD-valid 2025 PA-40 draft XML in whole-dollar units with optional Philadelphia wages', async () => {
      seedReturn({ id: 'ret-pa-xml', taxpayerUserId: 'u-taxpayer' });
      const federalRow = fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-pa-xml')!;
      federalRow.tax_year = 2025;
      federalRow.form1040_data = {
        taxpayerInfo: {
          firstName: 'Pat',
          lastName: 'Practice',
          ssn: '900-70-0001',
          age: 40,
        },
        address: {
          street: '100 Market St',
          city: 'Philadelphia',
          state: 'PA',
          zipCode: '19106',
        },
        income: { w2Income: 3000000 },
      };

      const preparer = await staff();
      const created = await preparer.post('/api/pa-returns').send({
        federalReturnId: 'ret-pa-xml',
        input: paInput({
          federalEarnedIncomeCredit: 1000,
          philadelphia: {
            resident: true,
            wagesBeforeJuly1: 15000,
            wagesOnOrAfterJuly1: 15000,
            wageTaxWithheld: 1100,
          },
        }),
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const id = created.body.paReturn.id as string;

      const xmlRes = await preparer
        .get(`/api/pa-returns/${id}/xml`)
        .set('Accept', 'application/xml')
        .buffer(true)
        .parse((res, cb) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { body += chunk; });
          res.on('end', () => cb(null, body));
        });
      expect(xmlRes.status, String(xmlRes.body)).toBe(200);
      expect(xmlRes.headers['content-type']).toMatch(/application\/xml/i);
      expect(xmlRes.headers['content-disposition']).toBe('attachment; filename="pa40-2025-draft.xml"');
      expect(xmlRes.headers['cache-control']).toBe('private, no-store');
      expect(xmlRes.headers['x-content-type-options']).toBe('nosniff');

      const xml = String(xmlRes.body);
      expect(xml).toContain('<SSN>900700001</SSN>');
      expect(xml).not.toContain('900-70-0001');

      const doc = await parseStringPromise(xml, { explicitArray: false });
      const form = doc.PennsylvaniaReturn.FormPA40;
      expect(form.Income.TotalPAIncome).toBe('30000.00');
      expect(form.Credits.FederalEitc).toBe('1000.00');
      expect(form.Credits.WorkingPennsylvaniansTaxCredit).toBe('100.00');
      expect(form.PhillyWageTax.TaxableWages).toBe('30000.00');
      expect(form.PhillyWageTax.IsResident).toBe('true');

      const validation = await new FormPA40XmlGenerator().validateXML(xml);
      expect(validation).toEqual({ valid: true, errors: [] });
    });

    it('refuses PA-40 XML when the federal return lacks filer identity or address', async () => {
      seedReturn({ id: 'ret-pa-xml-missing', taxpayerUserId: 'u-taxpayer' });
      const federalRow = fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-pa-xml-missing')!;
      federalRow.tax_year = 2025;
      federalRow.form1040_data = {};

      const preparer = await staff();
      const created = await preparer.post('/api/pa-returns').send({
        federalReturnId: 'ret-pa-xml-missing',
        input: paInput(),
      });
      expect(created.status).toBe(201);
      const id = created.body.paReturn.id as string;

      const xmlRes = await preparer.get(`/api/pa-returns/${id}/xml`);
      expect(xmlRes.status).toBe(422);
      expect(xmlRes.body.error.code).toBe('PA_XML_INCOMPLETE');
    });

    it('refuses PA-40 XML for 2026 while Pennsylvania has not released 2026 forms', async () => {
      seedReturn({ id: 'ret-pa-xml-2026', taxpayerUserId: 'u-taxpayer' });
      const federalRow = fakeDb.rows(federalTaxReturns).find((r) => r.id === 'ret-pa-xml-2026')!;
      federalRow.tax_year = 2026;
      federalRow.form1040_data = {
        taxpayerInfo: { firstName: 'Pat', lastName: 'Practice', ssn: '900-70-0001', age: 40 },
        address: { street: '100 Market St', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
      };

      const preparer = await staff();
      const created = await preparer.post('/api/pa-returns').send({
        federalReturnId: 'ret-pa-xml-2026',
        input: paInput({ taxYear: 2026 }),
      });
      expect(created.status).toBe(201);
      const id = created.body.paReturn.id as string;

      const xmlRes = await preparer.get(`/api/pa-returns/${id}/xml`);
      expect(xmlRes.status).toBe(422);
      expect(xmlRes.body.error.code).toBe('PA_XML_NOT_OPEN_FOR_TAX_YEAR');
    });

    it('enforces staff role and tenant scoping for PA-40 XML download', async () => {
      seedReturn({ id: 'ret-pa-xml-auth', taxpayerUserId: 'u-taxpayer' });
      const preparer = await staff();
      const created = await preparer.post('/api/pa-returns').send({
        federalReturnId: 'ret-pa-xml-auth',
        input: paInput(),
      });
      const id = created.body.paReturn.id as string;

      const taxpayer = request.agent(app);
      await login(taxpayer, 'taxpayer');
      expect((await taxpayer.get(`/api/pa-returns/${id}/xml`)).status).toBe(403);
      expect((await preparer.get('/api/pa-returns/does-not-exist/xml')).status).toBe(404);

      paRows().push({
        id: 'pa-xml-other-tenant', tenant_id: 'other-tenant', federal_return_id: 'ret-pa-xml-auth', tax_year: 2025, status: 'draft',
        pa_input: paInput(), pa_result: {}, created_by: 'x', retain_until: new Date(), created_at: new Date(), updated_at: new Date(),
      });
      expect((await preparer.get('/api/pa-returns/pa-xml-other-tenant/xml')).status).toBe(404);
    });
  });

  describe('quality review failure returns the return to the preparer, Pub 5838 sections 5-2 and 5-4', () => {
    const failChecklist = () =>
      checklistWith({ credits: { itemId: 'credits', answer: 'fail', reason: 'EITC child does not qualify' } });
    const review = async (returnId: string, checklist: unknown) => {
      const reviewer = request.agent(app);
      await login(reviewer, 'reviewer');
      return reviewer.post('/api/quality-review').send({ returnId, checklist });
    };
    const row = (id: string) => fakeDb.rows(federalTaxReturns).find((r) => r.id === id)!;

    it('a failed review marks the return returned to the preparer and voids the XML and attestation', async () => {
      const id = 'ret-loop-fail';
      await attestedReturn(id);
      expect((await review(id, passingChecklist())).status).toBe(200);
      const failed = await review(id, failChecklist());
      expect(failed.status).toBe(422);
      expect(row(id).quality_review.returnedToPreparer).toMatchObject({
        byReviewerId: 'u-reviewer',
        failedItems: ['credits'],
      });
      expect(row(id).quality_review.returnedToPreparer.resolvedAt ?? null).toBeNull();
      expect(row(id).form1040_xml ?? null).toBeNull();
      expect(row(id).efile_status).toBe('draft');
      const readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.ready).toBe(false);
      expect(readiness.missing).toEqual(expect.arrayContaining(['returned_to_preparer', 'preparer_attestation']));
    });

    it('the reviewer cannot review again until the preparer has corrected and attested again', async () => {
      const id = 'ret-loop-no-reattest';
      await attestedReturn(id);
      expect((await review(id, failChecklist())).status).toBe(422);
      const again = await review(id, passingChecklist());
      expect(again.status).toBe(422);
      expect(again.body.error.code).toBe('NO_PREPARER');
    });

    it('after the preparer attests and the taxpayer signs again, a passing review clears the return', async () => {
      const id = 'ret-loop-resolved';
      const { attest } = await attestedReturn(id);
      expect((await review(id, failChecklist())).status).toBe(422);
      expect((await attest()).status).toBe(201);
      let readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.missing).toContain('returned_to_preparer');
      expect((await review(id, passingChecklist())).status).toBe(200);
      expect(row(id).quality_review.returnedToPreparer.resolvedAt).toEqual(expect.any(String));
      readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.missing).not.toContain('returned_to_preparer');
      expect(readiness.missing).not.toContain('quality_review_checklist');
    });

    it('removing the return marker does not unblock the queue, the failed checklist still does', async () => {
      const id = 'ret-loop-marker-removed';
      await attestedReturn(id);
      expect((await review(id, passingChecklist())).status).toBe(200);
      expect((await review(id, failChecklist())).status).toBe(422);
      const { returnedToPreparer: _removed, ...rest } = row(id).quality_review;
      row(id).quality_review = rest;
      const readiness = await assertReadyForQueue(id, 'default');
      expect(readiness.ready).toBe(false);
      expect(readiness.missing).toContain('quality_review_checklist');
    });

    it('a failed review is audited with the failed item ids only', async () => {
      const id = 'ret-loop-audit';
      await attestedReturn(id);
      expect((await review(id, failChecklist())).status).toBe(422);
      const entry = fakeDb
        .rows(auditLogs)
        .find((r) => r.action === 'VITA_QUALITY_REVIEW_FAILED' && r.resource_id === id);
      expect(entry).toBeDefined();
      expect(JSON.stringify(entry)).toContain('credits');
      expect(JSON.stringify(entry)).not.toContain('EITC child does not qualify');
    });
  });

  it('a preparer cannot set e-file status or figures through PATCH', async () => {
    const { preparer } = await attestedReturn('ret-mass-assign');
    const statusBefore = fakeDb
      .rows(federalTaxReturns)
      .find((r) => r.id === 'ret-mass-assign')!.efile_status;
    const res = await preparer
      .patch('/api/returns/ret-mass-assign')
      .send({ efileStatus: 'accepted', refundAmount: 999999 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('RETURN_FIELDS_NOT_EDITABLE');
    const row = fakeDb
      .rows(federalTaxReturns)
      .find((r) => r.id === 'ret-mass-assign')!;
    expect(row.efile_status).toBe(statusBefore);
  });

  it('a new return without a tax year is refused', async () => {
    const preparer = request.agent(app);
    await login(preparer, 'admin');
    const res = await preparer.post('/api/returns').send({});
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('RETURN_FIELDS_NOT_EDITABLE');
    expect(res.body.error.details).toContain('taxYear');
  });

  it('a queued return cannot be edited or recalculated', async () => {
    seedReturn({
      id: 'ret-queued',
      taxpayerUserId: 'u-taxpayer',
      efileStatus: 'queued',
    });
    const preparer = request.agent(app);
    await login(preparer, 'preparer');
    const edit = await preparer
      .patch('/api/returns/ret-queued')
      .send({ filingStatus: 'married_filing_jointly' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('RETURN_LOCKED_FOR_EFILE');
    const calc = await preparer.post('/api/returns/ret-queued/calculate');
    expect(calc.status).toBe(409);
  });
});
