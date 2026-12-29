/**
 * Intake authorization contract.
 *
 * Intake sessions are sensitive tax-adjacent records: tenant boundaries and
 * taxpayer ownership must be enforced for reads and updates, not just returns.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { fakeDb } from '../utils/fakeDb';

const sessionStore = vi.hoisted(() => new Map<string, unknown>());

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
    // Test double for the mandatory PostgreSQL session store.
    pool: (() => {
      const sessions = sessionStore;
      return {
        query: async (sql: string, params: unknown[] = []) => {
          if (sql.startsWith('SELECT sess')) {
            const session = sessions.get(params[0] as string);
            return { rows: session ? [{ sess: session }] : [] };
          }
          if (
            sql.startsWith('INSERT INTO') &&
            sql.includes('(sess, expire, sid)')
          ) {
            sessions.set(params[2] as string, params[0]);
            return { rows: [{ sid: params[2] }] };
          }
          if (sql.startsWith('DELETE FROM'))
            sessions.delete(params[0] as string);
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

import { createApp } from '../../server/app';
import { hashPassword } from '../../server/identity/auth';
import { users, vitaIntakeSessions } from '@shared/schema';

process.env.jawn_vita_efile_diy_session_secret ??= 'intake-access-test-secret';
// Login and intake writes record HMAC-chained audit evidence (server/compliance/audit.ts).
process.env.jawn_vita_efile_diy_audit_hmac_key ??=
  'intake-access-test-audit-key';
const app = createApp({ sessionCookieSecure: false });

async function seedUser(
  id: string,
  username: string,
  role: string,
  tenantId = 'default',
) {
  fakeDb.rows(users).push({
    id,
    username,
    password_hash: await hashPassword('pw-' + username),
    role,
    tenant_id: tenantId,
    active: true,
    session_version: 0,
    mfa_enrolled_at: role === 'taxpayer' ? null : new Date(),
  });
}

function seedSession(id: string, tenantId: string, taxpayerUserId: string) {
  fakeDb.rows(vitaIntakeSessions).push({
    id,
    tenant_id: tenantId,
    taxpayer_user_id: taxpayerUserId,
    tax_year: 2024,
    workflow_state: 'intake_before_consent',
    retention_category: 'tax_7yr',
    legal_hold: false,
  });
}

async function login(
  agent: ReturnType<typeof request.agent>,
  username: string,
) {
  const res = await agent.post('/api/auth/login').send({
    username,
    password: 'pw-' + username,
  });
  const user = fakeDb.rows(users).find((row) => row.username === username);
  if (user && user.role !== 'taxpayer') {
    // Staff finish sign-in with a passkey (covered in apiContract.test.ts).
    // Store the session that step produces.
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MFA_REQUIRED');
    const cookie = String(res.headers['set-cookie']).match(/vita\.sid=([^;]+)/)![1];
    const sid = decodeURIComponent(cookie).replace(/^s:/, '').split('.', 1)[0];
    sessionStore.set(sid, JSON.stringify({
      cookie: { originalMaxAge: 28800000, httpOnly: true, sameSite: 'lax' },
      userId: user.id,
      userSessionVersion: user.session_version ?? 0,
      productId: 'jawn_vita_efile_diy',
      mfaVerified: true,
    }));
    return { ...res, status: 200 };
  }
  return res;
}

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.jawn_vita_efile_diy_session_secret = 'intake-access-test-secret';
  // Sign-in writes required audit evidence, which needs the audit signing key.
  process.env.AUDIT_HMAC_KEY = 'intake-access-test-audit-key';
});

beforeEach(async () => {
  fakeDb.reset();
  await seedUser('tax-a', 'tax-a', 'taxpayer');
  await seedUser('tax-b', 'tax-b', 'taxpayer', 'tenant-b');
  await seedUser('staff-a', 'staff-a', 'vita_preparer');
  seedSession('session-a', 'default', 'tax-a');
  seedSession('session-b', 'tenant-b', 'tax-b');
});

describe('intake tenant and ownership boundaries', () => {
  it('accepts the browser intake payload and persists its allowlisted fields', async () => {
    const taxpayer = request.agent(app);
    expect((await login(taxpayer, 'tax-a')).status).toBe(200);

    const response = await taxpayer.post('/api/intake').send({
      taxYear: 2024,
      household: {
        firstName: 'Ava',
        lastName: 'Taxpayer',
        filingStatus: 'single',
        dependents: 1,
      },
      income: { wages: 24000, interest: 120, otherIncome: 0 },
    });

    expect(response.status).toBe(201);
    expect(response.body.session).toMatchObject({
      taxpayerUserId: 'tax-a',
      primaryFirstName: 'Ava',
      primaryLastName: 'Taxpayer',
      maritalStatusDec31: 'single',
      metadata: {
        dependents: 1,
        income: { wages: 24000, interest: 120, otherIncome: 0 },
      },
    });
  });

  it('lists only the signed-in taxpayer\'s own intake sessions in their agency', async () => {
    await seedUser('tax-c', 'tax-c', 'taxpayer');
    seedSession('session-c', 'default', 'tax-c');
    // Same user id in another agency: must not leak across the agency boundary.
    seedSession('session-a-other-agency', 'tenant-b', 'tax-a');
    const taxpayer = request.agent(app);
    expect((await login(taxpayer, 'tax-a')).status).toBe(200);

    const created = await taxpayer.post('/api/intake').send({
      taxYear: 2024,
      household: {
        firstName: 'Ava',
        lastName: 'Taxpayer',
        filingStatus: 'single',
        dependents: 0,
      },
      income: { wages: 1000, interest: 0, otherIncome: 0 },
    });
    expect(created.status).toBe(201);

    const list = await taxpayer.get('/api/intake');
    expect(list.status).toBe(200);
    const ids = list.body.sessions.map((s: { id: string }) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining(['session-a', created.body.session.id]),
    );
    expect(ids).toHaveLength(2);

    const other = request.agent(app);
    expect((await login(other, 'tax-c')).status).toBe(200);
    const otherList = await other.get('/api/intake');
    expect(otherList.status).toBe(200);
    expect(
      otherList.body.sessions.map((s: { id: string }) => s.id),
    ).toEqual(['session-c']);
  });

  it('requires sign-in to list intake sessions', async () => {
    const response = await request(app).get('/api/intake');
    expect(response.status).toBe(401);
  });

  it('returns non-enumerating 404 and does not patch a cross-tenant session', async () => {
    const agent = request.agent(app);
    expect((await login(agent, 'staff-a')).status).toBe(200);

    const read = await agent.get('/api/intake/session-b');
    expect(read.status).toBe(404);
    expect(read.body.error.code).toBe('NOT_FOUND');

    const patch = await agent
      .patch('/api/intake/session-b')
      .send({ workflowState: 'ready_for_review' });
    expect(patch.status).toBe(404);

    const stored = fakeDb
      .rows(vitaIntakeSessions)
      .find((row) => row.id === 'session-b');
    expect(stored?.workflow_state).toBe('intake_before_consent');
  });

  it('allows same-tenant staff access but only the owning taxpayer can read', async () => {
    const staff = request.agent(app);
    expect((await login(staff, 'staff-a')).status).toBe(200);
    expect((await staff.get('/api/intake/session-a')).status).toBe(200);
    expect(
      (
        await staff
          .patch('/api/intake/session-a')
          .send({ primaryFirstName: 'Updated' })
      ).status,
    ).toBe(200);

    const nonOwner = request.agent(app);
    await seedUser('tax-c', 'tax-c', 'taxpayer');
    expect((await login(nonOwner, 'tax-c')).status).toBe(200);
    const response = await nonOwner.get('/api/intake/session-a');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('lets the owning taxpayer read but not perform staff-only updates', async () => {
    const taxpayer = request.agent(app);
    expect((await login(taxpayer, 'tax-a')).status).toBe(200);
    expect((await taxpayer.get('/api/intake/session-a')).status).toBe(200);
    expect(
      (
        await taxpayer
          .patch('/api/intake/session-a')
          .send({ primaryFirstName: 'Not allowed' })
      ).status,
    ).toBe(403);
  });

  it('rejects protected lifecycle and compliance fields instead of mass-assigning them', async () => {
    const staff = request.agent(app);
    expect((await login(staff, 'staff-a')).status).toBe(200);

    const response = await staff.patch('/api/intake/session-a').send({
      workflowState: 'file_accepted',
      legalHold: true,
      retentionDeadline: '2099-01-01T00:00:00.000Z',
      primaryIdVerificationStatus: 'verified',
      taxpayerUserId: 'tax-b',
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_INTAKE_UPDATE');

    const stored = fakeDb
      .rows(vitaIntakeSessions)
      .find((row) => row.id === 'session-a');
    expect(stored?.workflow_state).toBe('intake_before_consent');
    expect(stored?.legal_hold).toBe(false);
    expect(stored?.taxpayer_user_id).toBe('tax-a');
  });
});
