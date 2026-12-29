import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import { fakeDb } from '../utils/fakeDb';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return {
    logger: stub,
    createLogger: () => stub,
    redact: (value: unknown) => value,
  };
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
      const sessions = new Map<string, unknown>();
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
import { users, federalTaxReturns, marylandTaxReturns } from '@shared/schema';

process.env.jawn_vita_efile_diy_session_secret ??= 'pdf-test-session-secret';
const app = createApp({ sessionCookieSecure: false });

async function seedUser(id: string, username: string, role: string) {
  fakeDb.rows(users).push({
    id,
    username,
    password_hash: await hashPassword(`pw-${username}`),
    role,
    tenant_id: 'default',
    active: true,
  });
}

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.jawn_vita_efile_diy_session_secret = 'pdf-test-session-secret';
  process.env.AUDIT_HMAC_KEY = 'pdf-test-hmac-key';
});

beforeEach(async () => {
  fakeDb.reset();
  await seedUser('u-owner', 'owner', 'taxpayer');
  await seedUser('u-other', 'other', 'taxpayer');
  fakeDb.rows(federalTaxReturns).push({
    id: 'return-pdf',
    tenant_id: 'default',
    taxpayer_user_id: 'u-owner',
    tax_year: 2024,
    filing_status: 'single',
    adjusted_gross_income: 4500000,
    taxable_income: 3050000,
    total_tax: 300000,
    refund_amount: 150000,
    efile_status: 'accepted',
    retry_count: 0,
    form1040_data: {
      taxpayerInfo: {
        firstName: 'Ada',
        lastName: 'Filer',
        ssn: '900-00-5678',
        age: 35,
      },
      address: {
        street: '2 Elm Street',
        city: 'Baltimore',
        state: 'MD',
        zipCode: '21202',
        county: 'baltimore_city',
      },
      income: { w2Income: 4500000 },
      calculations: { totalIncome: 4500000 },
    },
  });
  fakeDb.rows(marylandTaxReturns).push({
    id: 'md-return-pdf',
    tenant_id: 'default',
    federal_return_id: 'return-pdf',
    tax_year: 2024,
    filing_status: 'single',
    county_code: 'baltimore_city',
    maryland_agi: 4500000,
    maryland_tax: 120000,
    county_tax: 70000,
    state_refund: 65000,
    efile_status: 'accepted',
    retry_count: 0,
    form502_data: {
      countyName: 'Baltimore City',
      taxableIncome: 3050000,
      credits: { eitc: 20000 },
      effectiveStateRate: 3.2,
      effectiveCountyRate: 3.2,
    },
  });
});

async function loggedIn(username: string) {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/login')
    .send({ username, password: `pw-${username}` });
  return agent;
}

function binaryParser(
  res: NodeJS.ReadableStream,
  callback: (error: Error | null, body?: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer | string) =>
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
  );
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (error) => callback(error));
}

describe('taxpayer printable return export', () => {
  it('allows the owner to download a combined federal and Maryland PDF', async () => {
    const owner = await loggedIn('owner');
    const response = await owner
      .get('/api/returns/return-pdf/pdf')
      .buffer(true)
      .parse(binaryParser);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/pdf/);
    expect(response.headers['content-disposition']).toContain(
      'tax-return-2024.pdf',
    );
    const pdf = await PDFDocument.load(response.body);
    expect(pdf.getPageCount()).toBe(2);
  });

  it("does not reveal another taxpayer's return", async () => {
    const other = await loggedIn('other');
    const response = await other.get('/api/returns/return-pdf/pdf');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});
